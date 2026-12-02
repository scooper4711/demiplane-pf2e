import { describe, it, expect, vi } from "vitest";
import { DemiplaneApiError } from "@scooper4711/demiplane-api";
import { checkToken, describeCheckFailure } from "../../src/core/token-check.js";

function fakeClient(validate: () => Promise<void>) {
  return { setToken: vi.fn(), validateToken: vi.fn(validate) };
}

describe("checkToken", () => {
  it("reports a missing token without calling Demiplane", async () => {
    const client = fakeClient(async () => undefined);

    const check = await checkToken("  Bearer  ", client as never);

    expect(check.status).toBe("missing");
    expect(client.validateToken).not.toHaveBeenCalled();
  });

  it("accepts a token Demiplane validates, after stripping a pasted Bearer prefix", async () => {
    const client = fakeClient(async () => undefined);

    const check = await checkToken("Bearer abc.def.ghi", client as never);

    expect(check).toEqual({ status: "ok", message: "" });
    expect(client.setToken).toHaveBeenCalledWith("abc.def.ghi");
  });

  it("describes a failed validation", async () => {
    const client = fakeClient(async () => {
      throw new Error("GraphQL errors: Could not verify JWT: JWTExpired");
    });

    expect((await checkToken("abc.def.ghi", client as never)).status).toBe("expired");
  });

  it("removes line breaks and spaces a copy picked up inside the token", async () => {
    const client = fakeClient(async () => undefined);

    await checkToken("abc.de\nf.g hi", client as never);

    expect(client.setToken).toHaveBeenCalledWith("abc.def.ghi");
  });

  it.each(["hello", "abc.def", "abc.dé.ghi", "a.b.c.d"])(
    "rejects %j as not a token without calling Demiplane",
    async (pasted) => {
      const client = fakeClient(async () => undefined);

      expect((await checkToken(pasted, client as never)).status).toBe("rejected");
      expect(client.validateToken).not.toHaveBeenCalled();
    }
  );
});

describe("describeCheckFailure", () => {
  it.each([
    { name: "HTTP 401", error: new DemiplaneApiError(401, "GraphQL request", "url"), status: "rejected" },
    { name: "HTTP 403", error: new DemiplaneApiError(403, "GraphQL request", "url"), status: "rejected" },
    { name: "HTTP 503", error: new DemiplaneApiError(503, "GraphQL request", "url"), status: "unreachable" },
    { name: "HTTP 429", error: new DemiplaneApiError(429, "GraphQL request", "url"), status: "unreachable" },
    { name: "no network", error: new TypeError("Failed to fetch"), status: "unreachable" },
    { name: "expired JWT", error: new Error("JWTExpired"), status: "expired" },
    { name: "malformed header", error: new Error("Malformed Authorization header"), status: "rejected" },
    { name: "invalid JWT", error: new Error("invalid-jwt"), status: "rejected" },
    // Live Demiplane answers, 2026-12-02: every unusable token is "Could not verify JWT".
    {
      name: "bad signature",
      error: new Error("GraphQL errors: Could not verify JWT: JWSError JWSInvalidSignature"),
      status: "rejected",
    },
    {
      name: "cut-short token",
      error: new Error('GraphQL errors: Could not verify JWT: JWSError (JSONDecodeError "Not valid base64url")'),
      status: "rejected",
    },
  ])("maps $name to $status", ({ error, status }) => {
    const check = describeCheckFailure(error);

    expect(check.status).toBe(status);
    expect(check.message).not.toBe("");
  });

  it("says Demiplane is busy, not offline, when it answers with an error", () => {
    const check = describeCheckFailure(new DemiplaneApiError(503, "GraphQL request", "url"));

    expect(check.message).toContain("isn't answering");
    expect(check.message).not.toContain("internet");
  });

  it("passes other Demiplane errors through without blaming the token", () => {
    const check = describeCheckFailure(new Error("field 'x' not found"));

    expect(check.status).toBe("error");
    expect(check.message).toContain("field 'x' not found");
  });

  it("handles non-Error rejections", () => {
    expect(describeCheckFailure("boom").message).toContain("boom");
  });
});
