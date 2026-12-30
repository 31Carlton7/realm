import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * A skill directory's content hash: every file's relative path, size and bytes, in path order.
 *
 * Dot-entries are skipped at every depth, the same files `resources` hides: opening a skill in Finder
 * writes a `.DS_Store`, and that is not an edit. Throws on a directory it cannot read; callers treat
 * that as "edited", which is the side that never overwrites anything.
 */
export function skillHash(dir: string): string {
  const hash = createHash("sha256");
  const walk = (sub: string): void => {
    for (const name of readdirSync(join(dir, sub)).filter((n) => !n.startsWith(".")).sort()) {
      const rel = sub ? `${sub}/${name}` : name;
      const st = statSync(join(dir, rel));
      if (st.isDirectory()) walk(rel);
      else if (st.isFile()) hash.update(`${rel}\0${st.size}\0`).update(readFileSync(join(dir, rel)));
    }
  };
  walk("");
  return hash.digest("hex");
}

/**
 * Every version of each bundled skill this repo had shipped before Realm started recording what it
 * installed, by `skillHash`, computed from the git history of `skills/<id>` on Dec 29 2026.
 *
 * An install from before then has no recorded hash. If it still matches one of these, it is a copy
 * Realm put there and nobody touched, so it can be updated; anything else is treated as edited.
 * Frozen: installs from here on record their own hash, so this never needs a new entry.
 */
export const PAST_BUNDLED: Readonly<Record<string, readonly string[]>> = {
  "app-growth": [
    "63a5245bc56c94e836d481908555681ac815dc58aa2d3e0efddb9ed6da73e697",
  ],
  "app-store-review": [
    "89acd200a6d31f76d42e019607d7e510c7b457843f4447d300eb903cb9738b71",
  ],
  "browsing": [
    "3af04814cec2d988fa752c595b375f834287c094b139a4e5fcf8715a59102dd8",
    "43b7079e23b5f1a8eeb666415165cc25a98efc211f2a1a2c7ea24d03cc561e1f",
    "5715b5b05cd5e2d1401bf7540c010d28a6b46de6d291c6291a6b4fbb621a4001",
    "5b1a61cbba17402e165d39dbc43072db3845e5cfa7d34da01aac3253dd88a9a8",
    "64779daf30692169cf9e5c2c2118a94fcbf840e408ba7d852528924bb8f1a0fd",
    "6cc779ebb505276c0fecf5b6ca4a34940eb874598cd7e9c5f62b77f6f3a5f86a",
    "8c28850fa1e7f0e86dcaff0766a7f796b03a9b92cf4d8d7a54b9a7326c815b10",
    "c5702afffa50732dfcd884d37ec44d233a0d656e9a0d24d7875930de333caaa4",
    "e87df3db7bf507b5809ef0ca65e88675b785a78e15715647da3b4687df70e0c2",
  ],
  "deslop": [
    "3af2e553772f1f3e4fc4301fb60a19b60a101170e48a3fdcc4afae156993573d",
  ],
  "heavy-work": [
    "d73a57ba9734f50fbf2b7c4a37a803799fe4089d105734270268e7b71a12a54a",
  ],
  "ios-hot-reload": [
    "6f2a63ec2604068cc75a598c6a1e9cd5e62d65a2790b31ac5eee107390481b8d",
  ],
  "ios-simulator": [
    "05a6c0ae8b5b680864c6bd2094f4a95daaec4ff9548c562264e3574e3682e86c",
    "2d1bf1b50926557cc630e79d9e38d6e392ca61947a63d0f25219f8e3f3eff12a",
    "6bc43fde55b9b6fb86e9d0584e58f6755fd51e0b6e9a53c4f26d0a4d1034f4d3",
    "82141054a8235e30631b163bd6b36ed6546182af12d8aa2cd701d9e0256398ad",
    "91bb5532088b3e819c14ec970acd5e8af4351d79816d61a325161d925aac01f7",
    "c6cba1bf74794aadf83903bcd2fb86ed8c9f05b0b186966293772ff1f5430e65",
    "c9e308b6354937fcfe8dcadd4c2ab743f9ef258b4f0cb5955246336a166a5980",
    "ff95ffd8ffa98cc3a0835ea2784619543a61fc71eb70c0986dacb3c48cc8b388",
  ],
  "lecture-notes": [
    "737c5eb113e88565ead53dd42f7d6327f26c2e171c373f488937958aa9a082ab",
  ],
  "mac": [
    "59edd4af106ca212711bd0476fd68a6620534be8d3272a3599f710e18ada5b25",
    "6f790956b9703e541110fc2ce3484d1d8aec4f931e20e179ffc6323fbd81e418",
    "74e86a2266f05aca31768c1d79184741a37aff9307a1527e17161a194f1b77dd",
  ],
  "mac-app-design": [
    "91997d4a83baa286df11f878ef587491e4b200b36444ed027950044c20faecf3",
  ],
  "mac-upkeep": [
    "6afeca5aa0352eebef8604cd550c309a3abb0e8b1659623408c69e346df0c410",
  ],
  "ship-feature": [
    "cc0060ba66c56ea6c939873de34093bf1514ecb9ce185611bb64afe8b4d5297c",
    "dce8629fe33dbf1938759aed119d6f4349a19e7d9d81f04b7f763b9b10d94cc7",
  ],
  "study-guide": [
    "541bf9672dc432cd5a018b00a83898f0b61d474e51acf7a0e5caf90d91715ee4",
    "cdcab2b9574a60a7b9ffea7cfc5e5d5c87f44ec05a1d022b8e3c83140969b6bb",
    "e2cecc92e2b0a81c8f6e0c94b90a21ebc24a3b1743ae044e288a1647b511417c",
  ],
  "swiftui": [
    "caa670256b2c58c2d3b7bd6a15f31241f74a53d6d446ae380d7bc9ee03e531e7",
  ],
};
