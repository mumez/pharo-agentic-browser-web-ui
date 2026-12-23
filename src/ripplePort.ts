// Overrides the build-time Ripple port, e.g. to switch between several Pharo images.
const RIPPLE_PORT_PARAM = "ripple-port";
const MAX_PORT = 65535;

export function parseRipplePort(value: string): number | null {
    if (!/^\d+$/.test(value)) return null;
    const port = Number(value);
    return port >= 1 && port <= MAX_PORT ? port : null;
}

export interface ResolvedRipplePort {
    port: number;
    // The rejected query value when `port` is the default because of it, otherwise null.
    invalidValue: string | null;
}

export function resolveRipplePort(search: string, defaultPort: number): ResolvedRipplePort {
    const value = new URLSearchParams(search).get(RIPPLE_PORT_PARAM);
    if (!value) return { port: defaultPort, invalidValue: null };
    const port = parseRipplePort(value);
    return port === null
        ? { port: defaultPort, invalidValue: value }
        : { port, invalidValue: null };
}

// The valid port given in the query, or null when the default port is in use.
export function ripplePortInQuery(search: string): number | null {
    return parseRipplePort(new URLSearchParams(search).get(RIPPLE_PORT_PARAM) ?? "");
}

// The same page connecting to `port`, or to the default port when null.
export function urlWithRipplePort(href: string, port: number | null): string {
    const url = new URL(href);
    if (port === null) url.searchParams.delete(RIPPLE_PORT_PARAM);
    else url.searchParams.set(RIPPLE_PORT_PARAM, String(port));
    return url.href;
}
