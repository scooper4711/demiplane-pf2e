import { describe, it, expect } from "vitest";
import { toUserFacingTokenError, toUserFacingSyncError, TOKEN_HELP_URL } from "../../src/core/token.js";

describe("toUserFacingTokenError", () => {
  it("translates the observed expired-JWT failure", () => {
    expect(toUserFacingTokenError(new Error("GraphQL errors: could not verify: Jwt expired"))).toContain(
      "token has expired"
    );
  });

  it("translates Hasura JWT expiry variants", () => {
    expect(toUserFacingTokenError("Could not verify JWT: JWTExpired")).toContain("token has expired");
    expect(toUserFacingTokenError(new Error("GraphQL: JWTExpired"))).toContain("token has expired");
  });

  it("calls a mangled token rejected, not expired", () => {
    expect(toUserFacingTokenError("Could not verify JWT: JWSError JWSInvalidSignature")).toContain(
      "rejected your token"
    );
  });

  it("translates rejected-token failures", () => {
    expect(toUserFacingTokenError(new Error("GraphQL errors: invalid JWT"))).toContain("rejected your token");
    expect(toUserFacingTokenError("request failed with status 401 Unauthorized")).toContain("rejected your token");
  });

  it("returns null for unrelated errors", () => {
    expect(toUserFacingTokenError(new Error("Character not found"))).toBeNull();
    expect(toUserFacingTokenError("Rate limit exceeded")).toBeNull();
  });
});

describe("toUserFacingSyncError", () => {
  it("translates token failures and passes anything else through", () => {
    expect(toUserFacingSyncError(new Error("GraphQL errors: could not verify: Jwt expired"))).toContain(
      "token has expired"
    );
    expect(toUserFacingSyncError(new Error("Character not found"))).toBe("Character not found");
    expect(toUserFacingSyncError("plain string failure")).toBe("plain string failure");
  });

  it("points at the help URL's settings location", () => {
    expect(TOKEN_HELP_URL).toContain("getting-the-demiplane-token");
    expect(toUserFacingSyncError(new Error("Jwt expired"))).toContain("Your Demiplane Token");
  });
});
