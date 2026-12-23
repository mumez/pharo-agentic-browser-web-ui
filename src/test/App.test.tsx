import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import App from "../App";
import { MockWebSocket } from "./mocks";

vi.stubGlobal("WebSocket", MockWebSocket);

let dispose: (() => void) | undefined;

const openApp = (search: string) => {
    window.history.replaceState(null, "", `/${search}`);
    const root = document.createElement("div");
    document.body.append(root);
    const unmount = render(() => <App />, root);
    dispose = () => {
        unmount();
        root.remove();
    };
    return root;
};

const connectedPort = () => Number(new URL(MockWebSocket.lastInstance()!.url).port);

beforeEach(() => MockWebSocket.clearInstances());

afterEach(() => {
    dispose?.();
    window.history.replaceState(null, "", "/");
});

// The default must differ from the port in the URL, whatever PHARO_RIPPLE_PORT is.
const otherPort = __RIPPLE_PORT__ + 1;

describe("App Ripple port", () => {
    it("connects to the port in the URL and shows it in the sidebar", async () => {
        const root = openApp(`?ripple-port=${otherPort}`);
        expect(connectedPort()).toBe(otherPort);
        expect(root.querySelector(".alert-error")).toBeNull();
        expect(root.textContent).toContain(`Connecting... :${otherPort}`);
        await vi.waitFor(() => expect(root.textContent).toContain(`Connected :${otherPort}`));

        MockWebSocket.lastInstance()!.close();
        expect(root.textContent).toContain(`Disconnected :${otherPort}`);
    });

    it("falls back to the default port and reports an invalid value", async () => {
        const root = openApp("?ripple-port=abc");
        const message = `Invalid ripple-port "abc". Using the default port ${__RIPPLE_PORT__}.`;
        expect(connectedPort()).toBe(__RIPPLE_PORT__);
        expect(root.querySelector(".alert-error")?.textContent).toContain(message);
        await vi.waitFor(() => expect(root.textContent).toContain(`Connected :${__RIPPLE_PORT__}`));
        expect(root.querySelector(".alert-error")?.textContent).toContain(message);
    });
});
