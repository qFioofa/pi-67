/**
 * pi-67: the "6 7" meme around the chat.
 *
 * Splits the Pi fullscreen layout into three columns — left panel (a braille
 * hand holding a big 6), the chat, right panel (the mirrored hand holding a
 * big 7) — and bobs both sides up and down. The panels only exist while the
 * terminal is wide enough to keep the chat readable; away from fullscreen
 * (`pi --tui-mode regular`, non-TUI modes) the extension does nothing.
 *
 *   /67          status
 *   /67 on|off   show / hide both panels
 *   /67 sync     bob together instead of antiphase (the 6-7 scale tilt)
 *
 * Env: PI_67=0 disables the panels, PI_67_PHASE=sync|anti picks the phase.
 */
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  HStack,
  isViewportTUI,
  truncateToWidth,
  visibleWidth,
  type Color,
  type Component,
  type TUI,
} from "@earendil-works/pi-tui";
import { frame67, WIDTH, HEIGHT, type Phase, type Side, type Tone } from "./art.ts";

/** Panel widths: WIDTH art cells + gutters + one hairline border each. */
const PANEL_WIDTH = WIDTH + 2;
/** Below this the chat would be squeezed: no panels. */
const MIN_COLS = 100;
const MIN_ROWS = 26;
/** Frame tick: the art is a pure function of this, ~6 fps like a spinner. */
const SPIN_MS = 160;

/** Palette: hand/digit/sleeve read as distinct silhouettes in color too. */
function toneColor(theme: Theme, tone: Tone): Color {
  switch (tone) {
    case "digit":
      return theme.colors.accent;
    case "sleeve":
      return theme.colors.muted;
    default:
      return theme.colors.text;
  }
}

export default function (pi: ExtensionAPI) {
  if ((process.env.PI_67 ?? "1").toLowerCase() === "0") return;
  let phase: Phase = (process.env.PI_67_PHASE ?? "anti") === "sync" ? "sync" : "anti";
  let enabled = true;

  let uiTui: TUI | undefined;
  let uiTheme: Theme | undefined;
  let lastCtx: ExtensionContext | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  let layoutOriginal: Component | undefined;
  let layoutColumns: Component | undefined;
  let leftPanel: Component | undefined;
  let rightPanel: Component | undefined;

  const panelsFit = (): boolean => {
    if (!uiTui || !isViewportTUI(uiTui) || uiTui.mode !== "fullscreen") return false;
    const { columns, rows } = uiTui.terminal;
    return enabled && columns >= MIN_COLS && rows >= MIN_ROWS;
  };

  /** One panel: the braille frame centered in the column, styled by tone. */
  function panelRender(side: Side, theme: Theme, width: number): string[] {
    const rows = uiTui?.terminal.rows ?? 0;
    const lines: string[] = [];
    if (rows <= 0) return lines;
    const tick = Math.floor(Date.now() / SPIN_MS);
    const frame = frame67(side, tick, phase);
    const top = Math.max(0, Math.floor((rows - HEIGHT) / 2));
    const inner = Math.max(0, width - 1);
    const pad = Math.max(0, Math.floor((inner - WIDTH) / 2));

    for (let row = 0; row < rows; row += 1) {
      const artRow = row - top;
      if (artRow < 0 || artRow >= HEIGHT) {
        const blank = " ".repeat(Math.max(1, width));
        lines.push(side === "left" ? `${blank}${theme.style("│", { fg: theme.colors.borderMuted })}` : `${theme.style("│", { fg: theme.colors.borderMuted })}${blank}`);
        continue;
      }
      const text = frame.lines[artRow] ?? "";
      const tones = frame.tones[artRow] ?? [];
      // Group runs of equal tone into styled spans.
      let styled = "";
      let start = 0;
      const cells = [...text];
      for (let col = 1; col <= cells.length; col += 1) {
        const current = tones[col - 1] ?? "hand";
        if (col < cells.length && (tones[col] ?? "hand") === current) continue;
        const run = cells.slice(start, col).join("");
        const color = toneColor(theme, current);
        styled += theme.style(run, { fg: color, bold: current === "digit" });
        start = col;
      }
      const artPad = " ".repeat(pad);
      const rightPad = " ".repeat(Math.max(0, inner - pad - visibleWidth(text)));
      const body = truncateToWidth(`${artPad}${styled}${rightPad}`, inner, "…", true);
      const filled = body + " ".repeat(Math.max(0, inner - visibleWidth(body)));
      const border = theme.style("│", { fg: theme.colors.borderMuted });
      lines.push(side === "left" ? `${filled}${border}` : `${border}${filled}`);
    }
    return lines;
  }

  function applyLayout(): void {
    if (!uiTui || !isViewportTUI(uiTui) || !lastCtx) return;
    if (uiTui.mode !== "fullscreen") return;
    const internals = uiTui as unknown as { layoutRoot?: Component };
    if (!internals.layoutRoot) return;

    if (!layoutOriginal) layoutOriginal = internals.layoutRoot;
    if (!leftPanel) {
      leftPanel = {
        render: (width: number) => (uiTheme ? panelRender("left", uiTheme, width) : []),
        invalidate: () => {},
      };
    }
    if (!rightPanel) {
      rightPanel = {
        render: (width: number) => (uiTheme ? panelRender("right", uiTheme, width) : []),
        invalidate: () => {},
      };
    }
    if (!layoutColumns) {
      layoutColumns = new HStack(
        [
          {
            component: leftPanel,
            basis: PANEL_WIDTH,
            grow: 0,
            shrink: 0,
            visible: () => panelsFit(),
          },
          { component: layoutOriginal, basis: 0, grow: 1, shrink: 1, minSize: 1 },
          {
            component: rightPanel,
            basis: PANEL_WIDTH,
            grow: 0,
            shrink: 0,
            visible: () => panelsFit(),
          },
        ],
        { align: "stretch" },
      );
    }
    // When panels do not fit, the original root renders alone.
    const root = panelsFit() ? layoutColumns : layoutOriginal;
    if ((uiTui as unknown as { layoutRoot?: Component }).layoutRoot !== root) uiTui.setLayoutRoot(root);
  }

  function refresh(ctx: ExtensionContext): void {
    lastCtx = ctx;
    if (!ctx.hasUI || ctx.mode !== "tui") return;
    if (!uiTui) {
      ctx.ui.setWidget(
        "pi-67-probe",
        (tui, theme) => {
          uiTui = tui;
          uiTheme = theme;
          return { render: () => [], invalidate: () => {} };
        },
        { placement: "belowEditor" },
      );
      return;
    }
    applyLayout();
    uiTui.requestRender();
  }

  function statusText(): string {
    if (!enabled) return "pi-67: off";
    return `pi-67: on · phase ${phase} · panels ${PANEL_WIDTH} cols each (min ${MIN_COLS}x${MIN_ROWS})`;
  }

  // ── commands ─────────────────────────────────────────────────────────────
  pi.registerCommand("67", {
    description: "pi-67 meme panels: /67 [on|off|status|sync|anti]",
    handler: async (args, ctx) => {
      const arg = (args ?? "").trim().toLowerCase();
      if (arg === "on") enabled = true;
      else if (arg === "off") enabled = false;
      else if (arg === "sync") phase = "sync";
      else if (arg === "anti") phase = "anti";
      else if (arg !== "" && arg !== "status") {
        ctx.ui.notify("usage: /67 [on|off|status|sync|anti]", "warning");
        return;
      }
      refresh(ctx);
      ctx.ui.notify(statusText(), "info");
    },
  });

  // ── lifecycle ────────────────────────────────────────────────────────────
  pi.on("session_start", async (_event, ctx) => {
    refresh(ctx);
    if (!ctx.hasUI || ctx.mode !== "tui") return;
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (!uiTui) return;
      applyLayout();
      if (panelsFit()) uiTui.requestRender();
    }, SPIN_MS);
    (timer as unknown as { unref?: () => void }).unref?.();
  });

  // Layout can be rebuilt by the host (resize, overlay exit): keep our columns.
  pi.on("session_info_changed", async (_event, ctx) => refresh(ctx));
  pi.on("agent_start", async (_event, ctx) => refresh(ctx));
  pi.on("agent_end", async (_event, ctx) => refresh(ctx));

  pi.on("session_shutdown", async (_event, ctx) => {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
    if (uiTui && isViewportTUI(uiTui) && layoutOriginal) uiTui.setLayoutRoot(layoutOriginal);
    uiTui = undefined;
    uiTheme = undefined;
    lastCtx = undefined;
    layoutOriginal = undefined;
    layoutColumns = undefined;
    leftPanel = undefined;
    rightPanel = undefined;
    if (!ctx.hasUI) return;
    ctx.ui.setWidget("pi-67-probe", undefined);
  });
}
