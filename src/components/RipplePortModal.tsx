import { createSignal, onMount, Show } from "solid-js";
import { MAX_PORT, MIN_PORT, parseRipplePort } from "../ripplePort";

interface RipplePortModalProps {
    initialPort: number | null;
    defaultPort: number;
    // null means the default port.
    onConnect: (port: number | null) => void;
    onClose: () => void;
}

export default function RipplePortModal(props: RipplePortModalProps) {
    const [value, setValue] = createSignal(props.initialPort?.toString() ?? "");
    const [error, setError] = createSignal<string | null>(null);
    let inputRef: HTMLInputElement | undefined;

    // Also takes the focus off the sidebar menu, which closes it.
    onMount(() => inputRef?.focus());

    const handleSubmit = (e: Event) => {
        e.preventDefault();
        const text = value().trim();
        const port = parseRipplePort(text);
        if (text && port === null) {
            setError(`Port must be a number from ${MIN_PORT} to ${MAX_PORT}`);
            return;
        }
        props.onConnect(port);
    };

    return (
        <div
            class="modal modal-open"
            onClick={() => props.onClose()}
            onKeyDown={(e) => {
                if (e.key === "Escape") props.onClose();
            }}
        >
            <form
                onSubmit={handleSubmit}
                onClick={(e) => e.stopPropagation()}
                class="modal-box max-w-sm rounded-2xl bg-base-100 shadow-2xl"
            >
                <h3 class="font-bold text-lg mb-4">Ripple Port</h3>
                <Show when={error()}>
                    <div class="alert alert-error text-xs mb-4 py-2">
                        <span>{error()}</span>
                    </div>
                </Show>
                <div class="form-control">
                    <label class="label-text mb-1 opacity-70" for="ripple-port-input">
                        Port of the Pharo image to connect to
                    </label>
                    {/* Not type="number": it reports invalid text as "", which means default here. */}
                    <input
                        ref={inputRef}
                        id="ripple-port-input"
                        type="text"
                        inputmode="numeric"
                        autocomplete="off"
                        placeholder={String(props.defaultPort)}
                        class="input input-bordered w-full"
                        value={value()}
                        onInput={(e) => setValue(e.currentTarget.value)}
                    />
                    <p class="text-xs opacity-60 mt-1">
                        Leave blank for the default port. The page reloads to connect.
                    </p>
                </div>
                <div class="modal-action">
                    <button type="button" class="btn btn-ghost" onClick={() => props.onClose()}>
                        Cancel
                    </button>
                    <button type="submit" class="btn btn-primary">
                        Connect
                    </button>
                </div>
            </form>
        </div>
    );
}
