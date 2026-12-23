# ADR 0072: The Create page keeps the example's promise and starts in one press

Status: accepted — 2026-12-23 (takes effect with redesign step 3; amends ADR 0068)

The Create page says "ชอบคลิปไหน ทำแบบนั้นเลย". Three older rules would break that promise for a new sign-up, so on this page, and only here, they change. Mew decided this in the 2026-12-23 interview.

1. **A Conversion Trial may use every Example Clip's style**, also those that cost AI images. ADR 0068 kept styles with an external cost away from trials, which would have left four of the six examples closed to exactly the people the page is for. The cost stays bounded: the same eight images of the Starter AI Image Allowance pay for it, nothing is added. The permission belongs to the Create page's own request and its fixed list of examples. The public style library and MCP keep the rule of ADR 0068.
2. **The style decides the pictures of the first clip.** The First-Clip Path pins a blank brand, which removes the chosen style's look, and makes a trial's first clip use AI images whatever the style says. A clip started on the Create page skips both. Examples that mix stock with AI keep their mix and use about two of the eight images instead of all of them; stock and drawn ones use none.
3. **No Render Receipt inside the plan.** Minutes needed and minutes left stand beside the button, and one press starts the clip. When credits would be spent, for AI images or for Overflow Minutes, one question shows the amount first. All six opening examples use AI images, so paid accounts will see that question for most clips made from them; stock and drawn looks start in one press. The editor keeps the receipt before every render.

Considered and rejected: showing trials only the examples ADR 0068 allows (two of six), extra free images for trials (cost without evidence), and keeping the receipt for every clip (one more step for people who pay nothing extra).

A trial with fewer than three of its eight images left counts as having none, because one or two pictures cannot carry a clip in an AI look. When a trial has none left, or an account is on Free, the page shows styles that work without AI images and marks the others as part of Pro. It never offers an example the account cannot make.
