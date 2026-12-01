import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Tier 0 is not an unlock: it records that this achievement's history was already checked, so
  // only what is earned afterwards is announced.
  yield* sql`
    CREATE TABLE IF NOT EXISTS achievements_unlocked (
      achievement_id TEXT NOT NULL,
      tier INTEGER NOT NULL,
      unlocked_at TEXT NOT NULL,
      retroactive INTEGER NOT NULL,
      PRIMARY KEY (achievement_id, tier)
    )
  `;
});
