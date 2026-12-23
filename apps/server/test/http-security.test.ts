import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";

import { isAllowedOrigin } from "../src/util/http-security.js";

const request = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;

describe("isAllowedOrigin", () => {
  it("acepta la propia web, también detrás de un proxy, y a quien no es un navegador", () => {
    expect(isAllowedOrigin(request({ host: "snap.app", origin: "https://snap.app" }), [])).toBe(
      true,
    );
    const behindProxy = {
      host: "10.0.0.1",
      "x-forwarded-host": "snap.app",
      origin: "https://snap.app",
    };
    expect(isAllowedOrigin(request(behindProxy), [])).toBe(true);
    expect(isAllowedOrigin(request({ host: "snap.app" }), [])).toBe(true);
  });

  it("rechaza otras webs salvo que se permitan", () => {
    const other = request({ host: "snap.app", origin: "https://otra.example" });
    expect(isAllowedOrigin(other, [])).toBe(false);
    expect(isAllowedOrigin(other, ["https://otra.example"])).toBe(true);
    expect(isAllowedOrigin(request({ host: "snap.app", origin: "null" }), [])).toBe(false);
  });
});
