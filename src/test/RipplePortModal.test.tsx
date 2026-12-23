import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import RipplePortModal from "../components/RipplePortModal";
import { MAX_PORT, MIN_PORT } from "../ripplePort";

let dispose: (() => void) | undefined;

const setup = (initialPort: number | null = null) => {
    const onConnect = vi.fn();
    const onClose = vi.fn();
    const root = document.createElement("div");
    document.body.append(root);
    const unmount = render(
        () => (
            <RipplePortModal
                initialPort={initialPort}
                defaultPort={8080}
                onConnect={onConnect}
                onClose={onClose}
            />
        ),
        root
    );
    dispose = () => {
        unmount();
        root.remove();
    };
    const input = root.querySelector("input")!;
    const connectWith = (value: string) => {
        input.value = value;
        input.dispatchEvent(new InputEvent("input", { bubbles: true }));
        root.querySelector("form")!.dispatchEvent(
            new SubmitEvent("submit", { bubbles: true, cancelable: true })
        );
    };
    return { root, input, connectWith, onConnect, onClose };
};

afterEach(() => dispose?.());

describe("RipplePortModal", () => {
    it("starts empty with the default port as the placeholder", () => {
        const { input } = setup();
        expect(input.value).toBe("");
        expect(input.placeholder).toBe("8080");
    });

    it("starts with the port given in the URL", () => {
        expect(setup(9088).input.value).toBe("9088");
    });

    it("connects to a valid port", () => {
        const { connectWith, onConnect } = setup();
        connectWith(" 9088 ");
        expect(onConnect).toHaveBeenCalledExactlyOnceWith(9088);
    });

    it("connects to the default port when left blank", () => {
        const { connectWith, onConnect } = setup(9088);
        connectWith("");
        expect(onConnect).toHaveBeenCalledExactlyOnceWith(null);
    });

    it.each(["abc", "0", "70000"])("shows an error instead of connecting to %s", (value) => {
        const { root, connectWith, onConnect } = setup();
        connectWith(value);
        expect(onConnect).not.toHaveBeenCalled();
        expect(root.querySelector(".alert-error")?.textContent).toContain(
            `${MIN_PORT} to ${MAX_PORT}`
        );
    });

    it("closes without connecting on a backdrop click", () => {
        const { root, onConnect, onClose } = setup();
        root.querySelector<HTMLElement>(".modal")!.click();
        expect(onClose).toHaveBeenCalledOnce();
        expect(onConnect).not.toHaveBeenCalled();
    });

    it("stays open on a click inside the box", () => {
        const { input, onClose } = setup();
        input.click();
        expect(onClose).not.toHaveBeenCalled();
    });

    it("closes without connecting on Escape", () => {
        const { input, onConnect, onClose } = setup();
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(onClose).toHaveBeenCalledOnce();
        expect(onConnect).not.toHaveBeenCalled();
    });

    it("closes without connecting on Cancel", () => {
        const { root, onConnect, onClose } = setup();
        root.querySelector<HTMLButtonElement>("button[type=button]")!.click();
        expect(onClose).toHaveBeenCalledOnce();
        expect(onConnect).not.toHaveBeenCalled();
    });
});
