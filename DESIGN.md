# nodi. Design system

## Product interface

Nodi is a private, session-based expense utility used by friends, often on a phone during a shared outing. Its interface should keep the arithmetic visible and the system itself quiet. The product homepage is a working tool, never a marketing page.

## Color tokens

Primitive values (light):

- Canvas `#F7F7F2`
- Surface `#FFFFFF`
- Brand forest `#223F35`
- Accent leaf `#C5E5A5`
- Primary text `#191C19`
- Secondary text `#747970`
- Muted surface `#EFEFE9`
- Border `#E4E5DE` (dividers); field border `#868C84` (inputs, 3:1)
- Success `#397352`
- Error `#B84A4A`
- Warning `#9A702C`

Dark values:

- Canvas `#151815`; surface `#222722`; elevated surface `#2A302A`
- Brand `#C5E5A5`; accent `#223F35`; primary text `#F2F4EC`
- Secondary `#A0A89D`; border `#363D36`
- Success `#83C99A`; error `#E38D8D`; warning `#D7B56E`

Use color for actions and semantic states, not as a fill for every container. Validate contrast in implementation; use readable semantic foregrounds where the supplied pair is insufficient.

## Type

Geist Sans where already available, otherwise a system sans stack with strong Vietnamese support. Use restrained weights, sentence case, and tabular numerals for amounts. Avoid remote font dependencies.

## Shape and layout

Use an 8px base spacing rhythm, 8–14px control radii, compact contextual panels, and 44px minimum touch controls. Prefer whitespace and dividers over nested cards. On mobile, keep core lobby actions within thumb reach and respect safe-area insets. On wide screens, use up to 1040px: settlement pairs its transfers with the debt web, a group pairs its expenses with member balances. Forms and lists stay within 600px.

## Components and states

Buttons have clear primary, secondary, and destructive hierarchy. Inputs have visible labels, errors, and focus rings. Lists use clear chronology, meaningful empty states, and distinct settlement states. Dialogs/sheets are reserved for focused or contextual tasks. Support keyboard operation, reduced motion, system theme, and a manual theme override.

## Motion

One curve, `cubic-bezier(.22,1,.36,1)`: 150ms for feedback, 240–380ms for sheets and page changes. Motion explains a change and never delays information.

- Focal moment: the debt web pulls every pairwise debt down to the final transfers, once on arrival. The transfer list is readable the whole time, and a toggle replays it.
- Continuity: a group's name travels between its home row and its page (View Transitions).
- Feedback: totals count from their previous value, a new row lands with a fading accent tint, sheets leave faster than they arrive.
- Primary and secondary buttons fill with their own inverse from the point the pointer enters, and drain where it leaves. The effect never leaves the button.
- A newly saved bill prints out once, top to bottom.
- Reduced motion keeps short fades and colour changes, and shows the debt web already settled.

## Interface signature

The debt web (`web.js`) is the one rich element. It always draws real solver output and lives on the settlement page only. It appears for 3–8 people with a non-trivial result; plain sender → recipient rows always carry the same information, so nobody has to read the graph.

## Voice

Plain Vietnamese, sentence case, no exclamation marks. Name the thing people see: `khoản chi`, `số dư`, `quyết toán`, `thêm bằng tên` (never "hồ sơ giữ chỗ"). Errors say what is wrong and how to fix it. Do not make `nodi` the subject of a sentence ("nodi tính…"); say what the person does or sees. Never imply that groups sync between devices while they are stored in one browser. Spelling: `khóa`, `xóa`, `tùy`.
