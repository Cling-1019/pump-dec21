# Strategy notes — pump.fun 6H paper sprint, Dec 21

## What this bot is trying to do

Most fresh pump.fun launches die within minutes. The few that run
usually share two early signs: the creator put real SOL behind the
launch instead of launching empty, and at least one outsider bought
in the first few slots without being asked. This bot waits for
exactly that combination and ignores everything else.

## Entry rules

- The launch must be fresh: no more than eight slots old when the
  bot decides, because the edge is in the first move, not the chase.
- The creator must have staked between half a SOL and eight SOL.
  Below half a SOL the creator has nothing to lose; above eight the
  curve is already heavy and late buyers are exit liquidity.
- At least one outsider must have bought at least a tenth of a SOL.
  One real stranger is worth more than a loud ticker name.
- If the creator sells at any point before entry, the launch is
  dead to us, however good it looked a slot earlier.
- Ticket size is a twenty-fifth of a SOL, at most five positions
  at once, at most three new buys in a single batch. Small tickets
  keep any single rug from ending the day.

## Exit rules

- Profits come off on a ladder: sell forty percent at plus forty,
  half of what remains at plus one hundred twenty, and everything
  at plus two hundred sixty. Taking money off the table early is
  the whole game in a six-hour sprint.
- A creator dump exits the whole position immediately, at whatever
  slippage the curve demands. Waiting for a better price after the
  creator leaves is how paper profits become paper losses.
- A forty-five percent drawdown from entry value also exits in
  full. The stop is wide because these curves are violent, but it
  is a stop, not a suggestion.
- Nothing is held longer than eight hundred slots. A launch that
  has not moved by then is not going to move for us.

## Discipline

The bot is deterministic: no clock, no randomness, sorted
iteration everywhere, so the same tape always produces the same
orders. It only uses events already seen, never peeks ahead, and
it trades paper money only. Ranking between competing launches
favours the one outsiders paid most to join, with a small bonus
per distinct outsider wallet, because breadth of demand matters
more than one whale's impulse buy.
