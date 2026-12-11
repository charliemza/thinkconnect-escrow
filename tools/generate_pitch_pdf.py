from pathlib import Path
from reportlab.lib.pagesizes import landscape
from reportlab.lib.units import inch
from reportlab.lib.colors import Color, white, HexColor
from reportlab.pdfgen import canvas
from reportlab.lib.utils import simpleSplit

OUT = Path(r"D:\Workspace\Proyectos\16_Diagnostico_y_Consultoria_IA_Empresas\06_Agentes_Autonomos_Finanzas_y_Web3\11_Cardano_DevX_Hackathon_2026\thinkconnect-escrow\PITCH.pdf")
W, H = landscape((1920, 1080))  # 16:9 points-ish via custom
# Use true 16:9 in points: 13.333in x 7.5in
PAGE = (13.333 * inch, 7.5 * inch)
W, H = PAGE

BG = HexColor("#0B1220")
PANEL = HexColor("#121A2B")
ACCENT = HexColor("#3DDC97")
ACCENT2 = HexColor("#5B8CFF")
TEXT = HexColor("#E8EEF9")
MUTED = HexColor("#9AA8C7")
WARN = HexColor("#F5C542")

def draw_bg(c):
    c.setFillColor(BG)
    c.rect(0, 0, W, H, fill=1, stroke=0)
    # top accent line
    c.setFillColor(ACCENT)
    c.rect(0, H - 8, W, 8, fill=1, stroke=0)
    # bottom bar
    c.setFillColor(PANEL)
    c.rect(0, 0, W, 42, fill=1, stroke=0)

def footer(c, page, total=7):
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 9)
    c.drawString(36, 16, "ThinkConnect Escrow  |  Cardano DevX Hackathon 2026  |  AlwaysTrue / IOG")
    c.drawRightString(W - 36, 16, f"{page} / {total}")

def heading(c, eyebrow, title, y):
    c.setFillColor(ACCENT)
    c.setFont("Helvetica-Bold", 11)
    c.drawString(48, y, eyebrow.upper())
    c.setFillColor(TEXT)
    c.setFont("Helvetica-Bold", 28)
    c.drawString(48, y - 36, title)

def wrap(c, text, x, y, max_width, font="Helvetica", size=12, leading=16, color=TEXT):
    c.setFillColor(color)
    c.setFont(font, size)
    lines = simpleSplit(text, font, size, max_width)
    for i, line in enumerate(lines):
        c.drawString(x, y - i * leading, line)
    return len(lines) * leading

def card(c, x, y, w, h):
    c.setFillColor(PANEL)
    c.roundRect(x, y, w, h, 12, fill=1, stroke=0)

def slide1(c):
    draw_bg(c)
    c.setFillColor(ACCENT)
    c.setFont("Helvetica-Bold", 12)
    c.drawString(48, H - 56, "CARDANO DEVX HACKATHON 2026  ·  ALWAYSTRUE & IOG")
    c.setFillColor(TEXT)
    c.setFont("Helvetica-Bold", 42)
    c.drawString(48, H - 120, "ThinkConnect Escrow")
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 16)
    wrap(c, "Multi-asset B2B milestone escrow and post-delivery warranty retention on Cardano — Blake2b-256 commit-reveal hash-locks, Plutus V3, and ContractsLibrary.", 48, H - 160, W - 96, size=15, leading=20, color=MUTED)

    cards = [
        ("Plutus V3", "Aiken validators with strict value conservation and a continuing UTxO state machine."),
        ("Multi-Asset", "ADA plus Cardano native stablecoins (USDM, DJED, USDA) via policy + asset name."),
        ("3 Live Preprod Txs", "Full create → release #1 → final release verified on Cardanoscan."),
    ]
    cw = (W - 48*2 - 24*2) / 3
    for i, (t, b) in enumerate(cards):
        x = 48 + i * (cw + 24)
        card(c, x, 110, cw, 170)
        c.setFillColor(ACCENT)
        c.setFont("Helvetica-Bold", 14)
        c.drawString(x + 18, 250, t)
        wrap(c, b, x + 18, 220, cw - 36, size=11, leading=15, color=MUTED)

    c.setFillColor(TEXT)
    c.setFont("Helvetica", 11)
    c.drawString(48, 70, "Team: ThinkConnect IA   ·   Builder: Carlos Ferro (carlos@thinkconnect.com.ar)")
    c.drawString(48, 54, "Repo: github.com/charliemza/thinkconnect-escrow")
    footer(c, 1)

def slide2(c):
    draw_bg(c)
    heading(c, "01 · The Problem", "B2B milestone payments leak trust and fees", H - 70)
    wrap(c, "Hardware, software, and cross-border supply contracts in LATAM still settle milestones with slow rails and weak proof of delivery.", 48, H - 130, W - 96, size=14, leading=19, color=MUTED)
    items = [
        ("High escrow & FX overhead", "Bank LCs and traditional escrow often cost 2–5% and take 3–7 business days per payout."),
        ("All-or-nothing settlement", "Ordinary transfers lack partial releases, cryptographic delivery proof, or warranty holdbacks."),
        ("Counterparty & dispute risk", "Buyers risk prepaying; sellers risk non-payment; disputes stall without neutral arbitration."),
    ]
    for i, (t, b) in enumerate(items):
        y = 390 - i * 105
        card(c, 48, y, W - 96, 92)
        c.setFillColor(ACCENT2)
        c.setFont("Helvetica-Bold", 14)
        c.drawString(72, y + 58, f"{i+1}. {t}")
        wrap(c, b, 72, y + 34, W - 140, size=12, leading=16, color=MUTED)
    footer(c, 2)

def slide3(c):
    draw_bg(c)
    heading(c, "02 · The Solution", "Hash-locked milestone escrow + warranty vault", H - 70)
    left = [
        "Buyer locks total value (ADA or stablecoin) across N milestones.",
        "ReleaseMilestone needs Ed25519 signer (buyer or arbiter) AND blake2b_256(preimage) == delivery_hash.",
        "Partial release pays one milestone and continues the script UTxO with milestones_remaining - 1.",
    ]
    right = [
        "RefundExpired returns remaining funds to buyer after deadline.",
        "DisputeResolve { buyer_bps } splits funds 0–10000 bps between buyer and seller.",
        "ContractsLibrary linear_vesting + settings + fee_cap for post-delivery retention and fee caps.",
    ]
    card(c, 48, 90, (W - 120) / 2, 380)
    card(c, 48 + (W - 120) / 2 + 24, 90, (W - 120) / 2, 380)
    c.setFillColor(ACCENT)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(72, 440, "Dual-factor release")
    c.drawString(72 + (W - 120) / 2 + 24, 440, "Protections & warranty")
    y = 400
    for t in left:
        h = wrap(c, "• " + t, 72, y, (W - 120) / 2 - 48, size=12, leading=16, color=MUTED)
        y -= h + 14
    y = 400
    for t in right:
        h = wrap(c, "• " + t, 72 + (W - 120) / 2 + 24, y, (W - 120) / 2 - 48, size=12, leading=16, color=MUTED)
        y -= h + 14
    footer(c, 3)

def slide4(c):
    draw_bg(c)
    heading(c, "03 · Architecture", "Full-stack Cardano: UI → MeshJS → Plutus V3", H - 70)
    cols = [
        ("1. Preprod Frontend", ["Vite + TypeScript", "CIP-30 wallets (Lace / Eternl / Vespr)", "In-browser Blake2b-256", "Blockfrost / Demeter keys", "Lock escrow from the browser"]),
        ("2. Off-chain SDK", ["MilestoneEscrowContract", "buyer ≠ seller ≠ arbiter", "create / release / refund / dispute", "@contracts-library/meshjs", "CLI: escrow-status/create/release"]),
        ("3. On-chain", ["milestone_escrow.spend", "linear_vesting (warranty)", "settings (governance)", "fee_cap (treasury)", "Plutus V3 / Aiken"]),
    ]
    cw = (W - 48*2 - 24*2) / 3
    for i, (title, bullets) in enumerate(cols):
        x = 48 + i * (cw + 24)
        card(c, x, 100, cw, 360)
        c.setFillColor(ACCENT if i < 2 else ACCENT2)
        c.setFont("Helvetica-Bold", 13)
        c.drawString(x + 18, 430, title)
        y = 400
        for b in bullets:
            h = wrap(c, "• " + b, x + 18, y, cw - 36, size=11, leading=15, color=MUTED)
            y -= h + 10
    c.setFillColor(WARN)
    c.setFont("Helvetica", 10)
    c.drawString(48, 70, "Preprod script hash (milestone_escrow.spend): 52ac4412c180806de14813c54984a61124f9431a01df77d1a95c6858")
    footer(c, 4)

def slide5(c):
    draw_bg(c)
    heading(c, "04 · Security & Testing", "P0 hardened invariants + automated suites", H - 70)
    card(c, 48, 90, (W - 120) / 2, 380)
    card(c, 48 + (W - 120) / 2 + 24, 90, (W - 120) / 2, 380)
    c.setFillColor(ACCENT)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(72, 440, "On-chain invariants")
    c.drawString(72 + (W - 120) / 2 + 24, 440, "Verified coverage")
    left = [
        "Value conservation: final release pays full locked_qty; partial requires paid_to_seller + continuing_qty == locked_qty.",
        "Role separation: buyer ≠ seller ≠ arbiter on-chain and in the SDK.",
        "Immutable continuing datum: terms (parties, asset, deadline, delivery_hash) cannot be silently rewritten.",
        "Anti double-satisfaction: only one escrow script input per transaction.",
    ]
    right = [
        "Aiken: 24 checks green (19 milestone_escrow + 5 giftcard scaffold).",
        "Vitest: 10/10 off-chain unit tests (datum encoding, parties, bps, ContractsLibrary).",
        "just build / just test pass on Server_IA (Yaci E2E optional; skips cleanly without devnet).",
        "Frontend: tsc + Vite production build with MeshJS browser polyfills.",
    ]
    y = 400
    for t in left:
        h = wrap(c, "• " + t, 72, y, (W - 120) / 2 - 48, size=11, leading=15, color=MUTED)
        y -= h + 12
    y = 400
    for t in right:
        h = wrap(c, "• " + t, 72 + (W - 120) / 2 + 24, y, (W - 120) / 2 - 48, size=11, leading=15, color=MUTED)
        y -= h + 12
    footer(c, 5)

def slide6(c):
    draw_bg(c)
    heading(c, "05 · Live On-Chain Proof", "Cardano Preprod — real MeshJS lifecycle", H - 70)
    wrap(c, "Script address: addr_test1wpf2c3qjcxqgqm0pfqfu2jvy5cgjf72rrgqa7a7349wxskq4nlm4p", 48, H - 125, W - 96, size=11, leading=14, color=WARN)
    rows = [
        ("1. createEscrow", "Lock 2×5 ADA + Blake2b-256 delivery hash", "20575c005b7992be5db24609aede7c2c710682b24113bbc6b633784ec5c87374"),
        ("2. releaseMilestone #1", "Pay 5 ADA to seller + continuing UTxO", "ccc4f0fedb4a225334e831ec766598e9dbd6fd2a59cd8f78ed1798389409cf45"),
        ("3. releaseMilestone final", "Reveal preimage, settle last 5 ADA, close", "89c22ee7bae4c02f1890eccfc5db058a5d1879ab51191e382521037ef510582f"),
    ]
    y0 = 430
    for i, (a, b, tx) in enumerate(rows):
        y = y0 - i * 110
        card(c, 48, y, W - 96, 96)
        c.setFillColor(ACCENT)
        c.setFont("Helvetica-Bold", 13)
        c.drawString(72, y + 68, a)
        c.setFillColor(MUTED)
        c.setFont("Helvetica", 11)
        c.drawString(72, y + 46, b)
        c.setFillColor(TEXT)
        c.setFont("Courier", 9)
        c.drawString(72, y + 22, tx)
        c.setFillColor(ACCENT2)
        c.setFont("Helvetica", 9)
        c.drawString(72, y + 8, "preprod.cardanoscan.io/transaction/" + tx)
    footer(c, 6)

def slide7(c):
    draw_bg(c)
    heading(c, "06 · Business & Roadmap", "Cheaper settlement, enterprise rails, mainnet", H - 70)
    card(c, 48, 90, (W - 120) / 2, 380)
    card(c, 48 + (W - 120) / 2 + 24, 90, (W - 120) / 2, 380)
    c.setFillColor(ACCENT)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(72, 440, "Revenue model")
    c.drawString(72 + (W - 120) / 2 + 24, 440, "2027 roadmap")
    left = [
        "Protocol fee 0.25%–0.50% on settled B2B milestones — materially cheaper than 2–5% traditional rails.",
        "Enterprise tier: invoice/PO automation, ERP webhooks, compliance reporting via ThinkConnect IA.",
        "Arbiter marketplace: certified commercial/technical arbiters with configurable resolution fees.",
    ]
    right = [
        "Q1 2027: Mainnet + USDM/DJED pilot with LATAM IT & hardware suppliers.",
        "Q2 2027: Milestone triggers from signed delivery receipts and e-invoicing APIs.",
        "Q3 2027: Multi-party sub-escrows and institutional custody integrations.",
        "Inspect & fork: https://github.com/charliemza/thinkconnect-escrow",
    ]
    y = 400
    for t in left:
        h = wrap(c, "• " + t, 72, y, (W - 120) / 2 - 48, size=11, leading=15, color=MUTED)
        y -= h + 14
    y = 400
    for t in right:
        h = wrap(c, "• " + t, 72 + (W - 120) / 2 + 24, y, (W - 120) / 2 - 48, size=11, leading=15, color=MUTED)
        y -= h + 14
    c.setFillColor(TEXT)
    c.setFont("Helvetica", 10)
    c.drawString(48, 58, "ThinkConnect IA · Carlos Ferro · carlos@thinkconnect.com.ar")
    footer(c, 7)

def main():
    c = canvas.Canvas(str(OUT), pagesize=PAGE)
    for fn in (slide1, slide2, slide3, slide4, slide5, slide6, slide7):
        fn(c)
        c.showPage()
    c.save()
    print(f"WROTE {OUT} bytes={OUT.stat().st_size}")

if __name__ == "__main__":
    main()
