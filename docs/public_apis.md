# Public APIs with FPL data

## GET https://fantasy.premierleague.com/api/bootstrap-static/

This API contains the following information -

1. `chips` - 8 entries (2 for each of the 4 chips)
1. `events` - 38 entries (1 for each of the 38 gameweeks)
1. `game_settings` - bunch of rules and standard numbers around the game
1. `game_config` - again bunch of rules and standard numbers around the game
1. `phases` - 11 entries (1 for each month) splitting the game into months and tracking some stats for the gameweeks in that month
1. `teams` - 20 entries (1 for each team) containing standard information about the football teams
1. `element_stats` - contains the stats present for each element and the name for the stat
1. `element_types` - 4 entries (GKP, DEF, MID, FWD) containing standard information about the positions
1. `elements` - contains stats about each of the 659 (at the time of writing this doc) players

## GET https://fantasy.premierleague.com/api/event/{{gw_id}}/live/

Contains the gameweek stats for each of the players. Live data for ongoing gameweek

1. `id` - ID of the player
1. `stats` - numbers for the player for the gameweek in the URL
1. `explain` - explaination for the points received by the player
1. `modified` - not sure what this is

## https://fantasy.premierleague.com/api/fixtures/?event={{gw_id}}

List of fixtures for the gameweek in query parameter along with stats (if finished)

## GET https://fantasy.premierleague.com/api/element-summary/{{player_id}}/

Stats for the players including -
1. `fixtures` - Upcoming fixtures
1. `history` - Historical gameweek data for current season
1. `history_past` - Historical stats from previous season - 1 per season

## GET https://fantasy.premierleague.com/gcs/plfpl-prod-static-content/plfpl-production/2026_27/

## References

1. [Postman collection documenting the APIs](https://www.postman.com/fplassist/fpl-assist/request/e3jbwhk/gameweek-fixtures)
