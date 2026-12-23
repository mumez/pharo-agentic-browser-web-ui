import { describe, expect, it } from "vitest";
import {
    parseRipplePort,
    resolveRipplePort,
    ripplePortInQuery,
    urlWithRipplePort,
} from "../ripplePort";

describe("parseRipplePort", () => {
    it.each([
        ["1", 1],
        ["2037", 2037],
        ["65535", 65535],
    ])("accepts %s", (value, expected) => {
        expect(parseRipplePort(value)).toBe(expected);
    });

    it.each(["", " ", "abc", "0", "65536", "70000", "-1", "+80", "80.5", "1e3", "0x50", "80a"])(
        "rejects %j",
        (value) => {
            expect(parseRipplePort(value)).toBeNull();
        }
    );
});

describe("resolveRipplePort", () => {
    it("uses the port given in the query", () => {
        expect(resolveRipplePort("?a=1&ripple-port=2037", 8080)).toEqual({
            port: 2037,
            invalidValue: null,
        });
    });

    it.each(["", "?a=1", "?ripple-port=", "?ripple-port"])(
        "uses the default port without an error for %j",
        (search) => {
            expect(resolveRipplePort(search, 8080)).toEqual({ port: 8080, invalidValue: null });
        }
    );

    it.each(["abc", "0", "70000", "-1", "80.5"])(
        "falls back to the default port and reports the invalid value %s",
        (value) => {
            expect(resolveRipplePort(`?ripple-port=${value}`, 8080)).toEqual({
                port: 8080,
                invalidValue: value,
            });
        }
    );
});

describe("ripplePortInQuery", () => {
    it.each([
        ["?ripple-port=8080", 8080],
        ["?ripple-port=abc", null],
        ["?ripple-port=", null],
        ["", null],
    ])("answers the port for %j", (search, expected) => {
        expect(ripplePortInQuery(search)).toBe(expected);
    });
});

describe("urlWithRipplePort", () => {
    const base = "http://localhost:8080/assets/agentic-browser/";

    it("adds the port", () => {
        expect(urlWithRipplePort(base, 9088)).toBe(`${base}?ripple-port=9088`);
    });

    it("replaces the port, keeping other parameters and the hash", () => {
        expect(urlWithRipplePort(`${base}?a=1&ripple-port=9087&b=2#top`, 9088)).toBe(
            `${base}?a=1&ripple-port=9088&b=2#top`
        );
    });

    it("removes the port, keeping other parameters and the hash", () => {
        expect(urlWithRipplePort(`${base}?a=1&ripple-port=9087#top`, null)).toBe(`${base}?a=1#top`);
    });

    it("leaves no trailing question mark when the port was the only parameter", () => {
        expect(urlWithRipplePort(`${base}?ripple-port=9087`, null)).toBe(base);
    });
});
