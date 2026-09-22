# Training data

We need to calculate the xP (expected points) for a player. The training data needs to be comprised of -
1. Aggregated data from the season for the player. The data needs to be an aggregate of the numbers from the same season. For example - per_90 numbers for different stats, average minutes played in last 5 games
1. Opponent team stats and difficulty aggregated over the same season.
1. Points scored in the gameweek

Each row of the data should be for one player for a single match in some gameweek. If the row is for gameweek x, then the aggregated stats in #1 and #2 from above section should be from the start of the same season to gameweek (x-1). Points scored should be from the gameweek that the row if for.

Caveats -
- For double gameweek we will consider the previous games played by the player
