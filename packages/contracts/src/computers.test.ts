import { expect, it } from "vitest";
import { SshTargetSchema } from "./computers";

const target = { host: "10.0.0.5", port: 22, user: "realm", alias: "box" };

it("refuses an SSH host, user or alias ssh would read as an option or split into words", () => {
  expect(SshTargetSchema.parse(target)).toEqual(target);
  expect(SshTargetSchema.parse({ ...target, host: "fe80::1%en0", alias: "box.prod" })).toMatchObject({ host: "fe80::1%en0" });
  for (const field of ["host", "user", "alias"] as const) {
    for (const bad of ["", "-oProxyCommand=touch /tmp/x", "-v", "box prod", "box\tprod", "box\nprod", "box\u0000", "box\u007f"]) {
      expect(SshTargetSchema.safeParse({ ...target, [field]: bad }).success, `${field} ${JSON.stringify(bad)}`).toBe(false);
    }
  }
});
