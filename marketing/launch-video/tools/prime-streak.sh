#!/bin/bash
# Day 6 of the hero's daily-reward streak (claimed yesterday, Lagos time) and verified emails for the cast, so the next claim in
# the app is day 7 and unlocks Mai Gadi Sule. There is no API to fake six past days, so this edits the scratch database; the API
# keeps players in memory, so restart it afterwards. Safe to re-run for another take.
#   DB=ar1_launchvideo PG_CONTAINER=after-round-1-postgres-1 tools/prime-streak.sh
set -euo pipefail
DB=${DB:-ar1_launchvideo}
PG=${PG_CONTAINER:-after-round-1-postgres-1}
YESTERDAY=$(TZ=Africa/Lagos date -d yesterday +%F)
docker exec -i "$PG" psql -v ON_ERROR_STOP=1 -U afterround1 -d "$DB" <<SQL
-- a re-take: undo an earlier day-7 unlock (grant, inventory, notice) so the claim unlocks him again
delete from item_grants where idempotency_key like 'streak-unlock:%' and player_id = (select id from players where username = 'tobi_lagos');
delete from inventory_items where item_id = 'char-mai-gadi' and player_id = (select id from players where username = 'tobi_lagos');
update players set daily_streak = 6, last_daily_claim = '$YESTERDAY' where username = 'tobi_lagos';
update players set email_verified_at = now() where email_verified_at is null and not is_bot;
select display_name, daily_streak, last_daily_claim from players where username = 'tobi_lagos';
SQL
