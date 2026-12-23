import {
    batch,
    createContext,
    useContext,
    createMemo,
    createSignal,
    createEffect,
    onCleanup,
    untrack,
} from "solid-js";
import type { JSX } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { AbClient } from "./client";
import {
    PermissionNotificationBatcher,
    createBrowserNotificationApi,
} from "./permissionNotificationBatcher";
import { CritReviewLauncher, type CritReviewState } from "./critReviewLauncher";
import { isApprovalMessage, isPendingApprovalMessage } from "./utils";
import type { RippleError } from "ripple-st-client";
import type {
    AgentPreset,
    TopicData,
    MessageData,
    ConfigOptionData,
    CommandData,
    CritReviewFinishKind,
    TopicStatus,
    TopicSettings,
    WorkingDirectoryInfo,
} from "./types";

interface AbState {
    agents: AgentPreset[];
    topics: TopicData[];
    selectedTopicId: string | null;
    messages: MessageData[];
    isConnecting: boolean;
    isConnected: boolean;
    ripplePort: number;
    error: string | null;
    availableCommands: CommandData[];
    modelOptions: ConfigOptionData | null;
    modeOptions: ConfigOptionData | null;
    critReviews: Record<string, CritReviewState | undefined>;
    // The last finished crit review round of each topic, until the next review starts.
    critReviewResults: Record<string, CritReviewResult | undefined>;
}

export interface CritReviewResult {
    kind: CritReviewFinishKind;
    unresolvedCount: number;
}

interface AbContextValue {
    state: AbState;
    selectedTopic: () => TopicData | null;
    connect: (host?: string, port?: number) => void;
    loadTopics: () => Promise<void>;
    createTopic: (
        title?: string,
        agentArguments?: string[],
        options?: { workingDirectory?: string; checkExistingDirectory?: boolean }
    ) => Promise<string>;
    listWorkingDirectories: () => Promise<WorkingDirectoryInfo[]>;
    renameTopic: (topicId: string, title: string) => Promise<void>;
    deleteTopic: (topicId: string) => Promise<void>;
    copyTopic: (topicId: string) => Promise<void>;
    selectTopic: (topicId: string) => Promise<void>;
    deselectTopic: () => void;
    setAgent: (topicId: string, agentArguments: string[]) => Promise<void>;
    setGoal: (topicId: string, goal: string) => Promise<void>;
    setModel: (topicId: string, optionId: string) => Promise<void>;
    setMode: (topicId: string, optionId: string) => Promise<void>;
    sendPrompt: (text: string) => void;
    cancelPrompt: () => void;
    resolveApproval: (messageId: string, optionId: string) => void;
    getTopicSettings: (topicId: string) => Promise<TopicSettings>;
    setTopicSettings: (topicId: string, settings: Partial<TopicSettings>) => Promise<void>;
    saveApp: () => Promise<void>;
    startCritReview: (topicId: string) => void;
    openReadyCritReview: (topicId: string, url: string) => boolean;
    dismissCritReview: (topicId: string) => void;
    showError: (message: string) => void;
    clearError: () => void;
}

export const errMsg = (err: unknown, fallback: string): string => {
    if (err instanceof Error) return err.message;
    if (
        err &&
        typeof err === "object" &&
        "message" in err &&
        typeof (err as { message: unknown }).message === "string"
    ) {
        return (err as { message: string }).message;
    }
    return fallback;
};

const BASE_TITLE = document.title;

const AbContext = createContext<AbContextValue>();

export function AbProvider(props: { children: JSX.Element }) {
    const [state, setState] = createStore<AbState>({
        agents: [],
        topics: [],
        selectedTopicId: null,
        messages: [],
        isConnecting: false,
        isConnected: false,
        ripplePort: __RIPPLE_PORT__,
        error: null,
        availableCommands: [],
        modelOptions: null,
        modeOptions: null,
        critReviews: {},
        critReviewResults: {},
    });

    let client: AbClient | null = null;
    let selectGeneration = 0;
    let reloadGeneration = 0;
    let pendingMessageAdds: Array<{ topicId: string; message: MessageData }> = [];
    let messageFlushRafId: number | null = null;

    const cancelMessageFlush = () => {
        if (messageFlushRafId !== null) {
            cancelAnimationFrame(messageFlushRafId);
            messageFlushRafId = null;
        }
        pendingMessageAdds = [];
    };

    const flushPendingMessageAdds = () => {
        messageFlushRafId = null;
        const adds = pendingMessageAdds;
        pendingMessageAdds = [];
        if (adds.length === 0) return;

        batch(() => {
            const selectedId = untrack(() => state.selectedTopicId);
            for (const { topicId, message } of adds) {
                if (selectedId === topicId) {
                    setState("messages", (prev) => {
                        const idx = prev.findIndex((m) => m.id === message.id);
                        if (idx !== -1) {
                            return [...prev.slice(0, idx), message, ...prev.slice(idx + 1)];
                        }
                        return [...prev, message];
                    });
                }
                setState(
                    "topics",
                    (t) => t.topicId === topicId,
                    "lastUpdated",
                    message.lastUpdated
                );
            }
        });
    };

    const scheduleMessageFlush = () => {
        if (messageFlushRafId !== null) return;
        messageFlushRafId = requestAnimationFrame(flushPendingMessageAdds);
    };

    const permissionNotificationBatcher = new PermissionNotificationBatcher({
        aggregationWindowMs: 3000,
        isDocumentHidden: () => document.visibilityState === "hidden",
        notificationApi: createBrowserNotificationApi(),
        getTopicTitle: (topicId: string) =>
            state.topics.find((topic) => topic.topicId === topicId)?.title ?? topicId,
        onActivate: () => {
            window.focus();
        },
    });

    const critReviewLauncher = new CritReviewLauncher({
        // The opener link stays intact: browsers refuse to navigate or close a cross-origin
        // tab without it, and only tabs in the same browsing context group are found by name.
        openPlaceholderTab: (target) => {
            const tab = window.open("", target);
            if (!tab) return null;
            try {
                tab.document.title = "Starting crit review...";
                tab.document.body.textContent = "Starting crit review...";
            } catch {
                // The named tab already shows a cross-origin review; keep it as it is.
                return { tab, isPlaceholder: false };
            }
            return { tab, isPlaceholder: true };
        },
        openUrlTab: (url, target) => window.open(url, target),
        describeError: (err) => errMsg(err, "Failed to start crit review"),
        onStateChange: (topicId, critState) =>
            setState("critReviews", topicId, critState ?? undefined),
    });

    const [hasNewMessage, setHasNewMessage] = createSignal(false);

    const handleVisibilityChange = () => {
        if (document.visibilityState === "hidden" && client) {
            client.saveApp().catch(() => {});
        } else {
            // Safe to clear unconditionally: hasNewMessage is only ever set for the topic
            // that was selected at the time (see messageAdded handler below), and the
            // selection can't change while the tab is hidden, so it still refers to the
            // topic the user is now looking at.
            setHasNewMessage(false);
        }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    onCleanup(() => {
        cancelMessageFlush();
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        permissionNotificationBatcher.dispose();
        critReviewLauncher.cancelAll();
        document.title = BASE_TITLE;
    });

    const selectedTopic = createMemo(() => {
        return state.topics.find((t) => t.topicId === state.selectedTopicId) || null;
    });

    const hasPendingApproval = createMemo(() =>
        state.messages.some((message) => isPendingApprovalMessage(message))
    );

    createEffect(() => {
        const topic = selectedTopic();
        if (!topic) {
            document.title = BASE_TITLE;
            return;
        }
        const prefix = hasPendingApproval() ? "?" : hasNewMessage() ? "*" : "";
        document.title = `${prefix}${topic.title} | ${BASE_TITLE}`;
    });

    const showError = (message: string) => setState("error", message);

    const clearError = () => setState("error", null);

    const connect = (host = "localhost", port = __RIPPLE_PORT__) => {
        if (client) {
            client.close();
        }
        cancelMessageFlush();
        critReviewLauncher.cancelAll();
        selectGeneration = 0;
        reloadGeneration = 0;

        setState({ isConnecting: true, isConnected: false, ripplePort: port, error: null });

        // Generate session token
        const sessionId = "agentic-browser-" + Math.random().toString(36).substring(2, 11);

        client = new AbClient(host, port, sessionId);

        client.onOpen(() => {
            setState({ isConnecting: false, isConnected: true });
            loadAgents();
            loadTopics();
        });

        client.onClose(() => {
            critReviewLauncher.cancelAll();
            setState({ isConnecting: false, isConnected: false });
        });

        client.onError((err: RippleError) => {
            console.error("Client connection error:", err);
            setState({
                isConnecting: false,
                error: err.message || "Connection failed",
            });
        });

        // Register push event hooks
        client.onEvent("topicAdded", (topic: TopicData) => {
            setState("topics", (prev) => {
                if (prev.some((t) => t.topicId === topic.topicId)) return prev;
                return [...prev, topic];
            });
        });

        client.onEvent("topicsUpdated", (requesterId: string) => {
            if (requesterId !== sessionId) {
                loadTopics();
            }
        });

        client.onEvent("topicRemoved", (topicId: string) => {
            setState("topics", (prev) => prev.filter((t) => t.topicId !== topicId));
            setState("critReviewResults", topicId, undefined);
            if (untrack(() => state.selectedTopicId) === topicId) {
                setHasNewMessage(false);
                setState({ selectedTopicId: null, messages: [] });
            }
        });

        client.onEvent("statusChanged", (topicId: string, status: TopicStatus) => {
            setState("topics", (t) => t.topicId === topicId, "status", status);

            // If this is the currently selected topic and status changed to endTurn, reload messages
            if (untrack(() => state.selectedTopicId) === topicId && status === "endTurn") {
                reloadMessages(topicId);
            }
        });

        client.onEvent("goalChanged", (topicId: string, goal: string) => {
            setState("topics", (t) => t.topicId === topicId, "goal", goal);
        });

        client.onEvent("messageAdded", (topicId: string, message: MessageData) => {
            // Coalesce rapid push events so the main thread stays responsive (e.g. sidebar clicks).
            pendingMessageAdds.push({ topicId, message });
            scheduleMessageFlush();

            if (
                document.visibilityState === "hidden" &&
                topicId === untrack(() => state.selectedTopicId)
            ) {
                setHasNewMessage(true);
            }

            if (isPendingApprovalMessage(message)) {
                permissionNotificationBatcher.queuePermissionRequest(topicId, message.id);
            } else if (isApprovalMessage(message)) {
                permissionNotificationBatcher.cancelPendingPermissionRequest(message.id);
            }
        });

        // The approval was already answered (e.g. by a timeout): reload so the stale
        // approval shows the server's answer and the next pending one becomes active.
        // reloadMessages writes state.messages, so only reload while the topic is still selected;
        // otherwise selecting it again loads fresh messages anyway.
        client.onEvent(
            "approvalResolveFailed",
            (topicId: string, messageId: string, err: RippleError) => {
                console.warn(`Approval ${messageId} already resolved:`, err.message);
                if (untrack(() => state.selectedTopicId) === topicId) reloadMessages(topicId);
            }
        );

        client.onEvent("critReviewStarted", (topicId: string, _port: number, url: string) => {
            critReviewLauncher.handleStarted(topicId, url);
        });

        client.onEvent("critReviewFailed", (topicId: string, reason: string) => {
            critReviewLauncher.handleFailed(topicId, reason);
        });

        client.onEvent(
            "critReviewFinished",
            (topicId: string, kind: CritReviewFinishKind, unresolvedCount: number) => {
                critReviewLauncher.handleFinished(topicId, kind);
                // Like the launcher, leave a starting review alone: the finish belongs to an
                // earlier round, and starting the review already cleared its badge.
                if (critReviewLauncher.isPending(topicId)) return;
                setState("critReviewResults", topicId, { kind, unresolvedCount });
            }
        );

        client.onEvent("modelChanged", (topicId: string, options: ConfigOptionData | null) => {
            if (untrack(() => state.selectedTopicId) === topicId) {
                setState("modelOptions", reconcile(options));
            }
        });

        client.onEvent("modeChanged", (topicId: string, options: ConfigOptionData | null) => {
            if (untrack(() => state.selectedTopicId) === topicId) {
                setState("modeOptions", reconcile(options));
            }
        });

        client.onEvent("commandsChanged", (topicId: string, commands: CommandData[]) => {
            if (untrack(() => state.selectedTopicId) === topicId) {
                setState("availableCommands", commands);
            }
        });
    };

    const loadAgents = async () => {
        if (!client) return;
        try {
            const agents = await client.listAgents();
            setState("agents", agents);
        } catch (err: unknown) {
            console.warn("Failed to load agents:", errMsg(err, "unknown error"));
        }
    };

    const loadTopics = async () => {
        if (!client) return;
        try {
            const list = await client.listTopics();
            setState("topics", list);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to load topics"));
        }
    };

    const createTopic = async (
        title = "Untitled",
        agentArguments: string[] = [],
        options: { workingDirectory?: string; checkExistingDirectory?: boolean } = {}
    ): Promise<string> => {
        if (!client) throw new Error("Not connected");
        const topicId = await client.createTopic(title, agentArguments, options);
        await loadTopics();
        return topicId;
    };

    const listWorkingDirectories = async (): Promise<WorkingDirectoryInfo[]> => {
        if (!client) throw new Error("Not connected");
        return client.listWorkingDirectories();
    };

    const renameTopic = async (topicId: string, title: string) => {
        if (!client) return;
        try {
            await client.setTitle(topicId, title);
            setState("topics", (t) => t.topicId === topicId, "title", title);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to rename topic"));
        }
    };

    const copyTopic = async (topicId: string) => {
        if (!client) return;
        try {
            const newTopicId = await client.copyTopic(topicId);
            // topicAdded push event will add the topic to the list automatically
            await selectTopic(newTopicId);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to copy topic"));
        }
    };

    const deleteTopic = async (topicId: string) => {
        if (!client) return;
        try {
            await client.deleteTopic(topicId);
            setState("topics", (prev) => prev.filter((t) => t.topicId !== topicId));
            if (state.selectedTopicId === topicId) {
                setHasNewMessage(false);
                setState({ selectedTopicId: null, messages: [] });
            }
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to delete topic"));
        }
    };

    const selectTopic = async (topicId: string) => {
        if (!client) return;
        if (state.selectedTopicId === topicId) return;

        const generation = ++selectGeneration;

        setHasNewMessage(false);

        // Update UI immediately; server select is fire-and-forget from the user's perspective.
        setState({
            selectedTopicId: topicId,
            messages: [],
            availableCommands: [],
            modelOptions: null,
            modeOptions: null,
        });
        reloadMessages(topicId);

        try {
            await client.selectTopic(topicId);
            if (generation !== selectGeneration) return;
        } catch (err: unknown) {
            if (generation !== selectGeneration) return;
            setState("error", errMsg(err, "Failed to select topic"));
        }
    };

    const deselectTopic = () => {
        setHasNewMessage(false);
        setState({
            selectedTopicId: null,
            messages: [],
            availableCommands: [],
            modelOptions: null,
            modeOptions: null,
        });
    };

    const reloadMessages = (topicId: string) => {
        if (!client) return;
        const generation = ++reloadGeneration;
        let accumulatedMessages: MessageData[] = [];
        client.getAllMessages(topicId, (chunk, done) => {
            if (generation !== reloadGeneration) return;
            accumulatedMessages = [...accumulatedMessages, ...chunk];
            if (done) {
                setState("messages", accumulatedMessages);
            }
        });
    };

    const setAgent = async (topicId: string, agentArguments: string[]) => {
        if (!client) return;
        try {
            await client.setAgent(topicId, agentArguments);
            setState("topics", (t) => t.topicId === topicId, "agentArguments", agentArguments);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to set agent"));
        }
    };

    const setGoal = async (topicId: string, goal: string) => {
        if (!client) throw new Error("Not connected");
        try {
            await client.setGoal(topicId, goal);
            setState("topics", (t) => t.topicId === topicId, "goal", goal);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to set goal"));
            throw err;
        }
    };

    const setModel = async (topicId: string, optionId: string) => {
        if (!client) return;
        try {
            if (state.selectedTopicId === topicId && state.modelOptions) {
                setState("modelOptions", "currentValue", optionId);
            }
            await client.setModel(topicId, optionId);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to set model"));
        }
    };

    const setMode = async (topicId: string, optionId: string) => {
        if (!client) return;
        try {
            if (state.selectedTopicId === topicId && state.modeOptions) {
                setState("modeOptions", "currentValue", optionId);
            }
            await client.setMode(topicId, optionId);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to set mode"));
        }
    };

    const sendPrompt = (text: string) => {
        if (!client || !state.selectedTopicId) return;
        client.sendPrompt(state.selectedTopicId, text);
    };

    const cancelPrompt = () => {
        if (!client || !state.selectedTopicId) return;
        client.cancelPrompt(state.selectedTopicId);
    };

    const getTopicSettings = async (topicId: string): Promise<TopicSettings> => {
        if (!client) throw new Error("Not connected");
        return client.getSettings(topicId);
    };

    const setTopicSettings = async (topicId: string, settings: Partial<TopicSettings>) => {
        if (!client) throw new Error("Not connected");
        try {
            await client.setSettings(topicId, settings);
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to update settings"));
            throw err;
        }
    };

    const saveApp = async () => {
        if (!client) return;
        try {
            await client.saveApp();
        } catch (err: unknown) {
            setState("error", errMsg(err, "Failed to save"));
        }
    };

    // Must run synchronously inside the click handler so the blank tab is not popup-blocked.
    const startCritReview = (topicId: string) => {
        if (!client) return;
        const c = client;
        const host = window.location.hostname || "localhost";
        if (critReviewLauncher.start(topicId, () => c.startCritReview(topicId, host))) {
            setState("critReviewResults", topicId, undefined);
        }
    };

    const openReadyCritReview = (topicId: string, url: string) =>
        critReviewLauncher.openReady(topicId, url);

    const dismissCritReview = (topicId: string) => {
        critReviewLauncher.dismiss(topicId);
        setState("critReviewResults", topicId, undefined);
    };

    const resolveApproval = (messageId: string, optionId: string) => {
        if (!client || !state.selectedTopicId) return;
        client.resolveApproval(state.selectedTopicId, messageId, optionId);
        permissionNotificationBatcher.cancelPendingPermissionRequest(messageId);

        // Optimistically resolve locally
        setState(
            "messages",
            (m) => m.id === messageId && isPendingApprovalMessage(m),
            "approvalOption",
            optionId
        );
    };

    return (
        <AbContext.Provider
            value={{
                state,
                selectedTopic,
                connect,
                loadTopics,
                createTopic,
                listWorkingDirectories,
                renameTopic,
                deleteTopic,
                copyTopic,
                selectTopic,
                deselectTopic,
                setAgent,
                setGoal,
                setModel,
                setMode,
                sendPrompt,
                cancelPrompt,
                resolveApproval,
                getTopicSettings,
                setTopicSettings,
                saveApp,
                startCritReview,
                openReadyCritReview,
                dismissCritReview,
                showError,
                clearError,
            }}
        >
            {props.children}
        </AbContext.Provider>
    );
}

export function useAb() {
    const context = useContext(AbContext);
    if (!context) {
        throw new Error("useAb must be used within an AbProvider");
    }
    return context;
}
