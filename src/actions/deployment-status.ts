import streamDeck, {
    action,
    DidReceiveSettingsEvent,
    KeyDownEvent,
    KeyUpEvent,
    SingletonAction,
    WillAppearEvent,
    WillDisappearEvent,
} from "@elgato/streamdeck";

const FORGE_API = "https://forge.laravel.com/api";

const POLL_INTERVAL_MS = 30_000;
const LONG_PRESS_MS = 500;
const FAST_POLL_INTERVAL_MS = 10_000;
const FAST_POLL_DURATION_MS = 2 * 60 * 1000;

type DeploymentStatusKind = "deployed" | "deploying" | "failed" | "queued";

const FORGE_STATUS_MAP: Record<string, DeploymentStatusKind> = {
    finished: "deployed",
    queued: "queued",
    deploying: "deploying",
    failed: "failed",
};

type PressAction = "open-forge" | "open-site" | "deploy" | "refresh";

type DeploymentSettings = {
    serverId?: string;
    siteId?: string;
    siteName?: string;
    project?: string;
    label?: string;
    shortPress?: PressAction;
    longPress?: PressAction;
};

type DeploymentResource = {
    id: string;
    type: "deployments";
    attributes: {
        status: string;
        commit?: { hash?: string; message?: string; author?: string; branch?: string };
        started_at?: string;
        ended_at?: string;
        created_at?: string;
    };
};

/** The subset of the Stream Deck action API this plugin needs. */
type ButtonAction = {
    id: string;
    setTitle(title: string): Promise<void>;
    setImage(image: string): Promise<void>;
};

// ── Global (shared) settings ─────────────────────────────────────────────────
// Token and org are configured once and shared by every button.

let globalToken: string | undefined;
let globalOrgSlug: string | undefined;
let globalSettingsLoaded = false;

const activeActions = new Map<string, { action: ButtonAction; settings: DeploymentSettings }>();

streamDeck.settings.onDidReceiveGlobalSettings(ev => {
    const global = ev.settings as { apiToken?: string; orgSlug?: string };
    globalToken = global.apiToken;
    globalOrgSlug = global.orgSlug;
    globalSettingsLoaded = true;

    for (const { action, settings } of activeActions.values()) {
        void refresh(action, settings);
    }
});

@action({ UUID: "com.jeroen-el-hahaoui.laravel-forge.deployment-status" })
export class DeploymentStatus extends SingletonAction<DeploymentSettings> {
    private readonly timers = new Map<string, ReturnType<typeof setInterval>>();
    private readonly keyDownAt = new Map<string, number>();

    override async onWillAppear(ev: WillAppearEvent<DeploymentSettings>): Promise<void> {
        const { id } = ev.action;
        activeActions.set(id, { action: ev.action, settings: ev.payload.settings });

        await refresh(ev.action, ev.payload.settings);
        if (!globalSettingsLoaded) streamDeck.settings.getGlobalSettings();

        this.startNormalPolling(id);
    }

    override onWillDisappear(ev: WillDisappearEvent<DeploymentSettings>): void {
        activeActions.delete(ev.action.id);
        this.clearTimer(ev.action.id);
    }

    override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<DeploymentSettings>): Promise<void> {
        const entry = activeActions.get(ev.action.id);
        if (entry) entry.settings = ev.payload.settings;
        await refresh(ev.action, ev.payload.settings);
    }

    override onKeyDown(ev: KeyDownEvent<DeploymentSettings>): void {
        this.keyDownAt.set(ev.action.id, Date.now());
    }

    override async onKeyUp(ev: KeyUpEvent<DeploymentSettings>): Promise<void> {
        const pressedAt = this.keyDownAt.get(ev.action.id) ?? Date.now();
        const heldMs = Date.now() - pressedAt;
        this.keyDownAt.delete(ev.action.id);

        const { settings } = ev.payload;
        const pressAction = heldMs >= LONG_PRESS_MS
            ? settings.longPress ?? "refresh"
            : settings.shortPress ?? "open-forge";

        const triggeredDeploy = await handlePressAction(pressAction, ev.action, settings);
        if (triggeredDeploy) this.startFastPolling(ev.action.id);
    }

    /** Poll using whatever settings are currently active for this button. */
    private poll(actionId: string): Promise<void> {
        const entry = activeActions.get(actionId);
        return entry ? refresh(entry.action, entry.settings) : Promise.resolve();
    }

    private startNormalPolling(actionId: string): void {
        this.clearTimer(actionId);
        this.timers.set(actionId, setInterval(() => void this.poll(actionId), POLL_INTERVAL_MS));
    }

    /** Poll frequently for a short window after a deploy, then fall back to normal. */
    private startFastPolling(actionId: string): void {
        this.clearTimer(actionId);
        const endTime = Date.now() + FAST_POLL_DURATION_MS;

        const timer = setInterval(async () => {
            await this.poll(actionId);
            if (Date.now() >= endTime) this.startNormalPolling(actionId);
        }, FAST_POLL_INTERVAL_MS);

        this.timers.set(actionId, timer);
    }

    private clearTimer(actionId: string): void {
        const timer = this.timers.get(actionId);
        if (timer !== undefined) {
            clearInterval(timer);
            this.timers.delete(actionId);
        }
    }
}

// ── Rendering ────────────────────────────────────────────────────────────────

async function refresh(action: ButtonAction, settings: DeploymentSettings): Promise<void> {
    const { serverId, siteId, project, label } = settings;

    if (!globalToken || !globalOrgSlug) {
        return showMessage(action, "Set API\nToken");
    }

    if (!serverId || !siteId) {
        return showMessage(action, "Setup\nForge");
    }

    try {
        const response = await fetch(
            `${FORGE_API}/orgs/${globalOrgSlug}/servers/${serverId}/sites/${siteId}/deployments?sort=-created_at&page[size]=1`,
            { headers: forgeHeaders() },
        );

        if (!response.ok) {
            return showMessage(action, "API\nError");
        }

        const { data } = await response.json() as { data: DeploymentResource[] };
        const latest = data[0];

        if (!latest) {
            return showMessage(action, `${settings.siteName ?? "Site"}\nNo deploys`);
        }

        const { attributes } = latest;
        const status = FORGE_STATUS_MAP[attributes.status] ?? "failed";
        const timestamp = attributes.ended_at ?? attributes.started_at ?? attributes.created_at;

        await action.setTitle("");
        await action.setImage(generateButtonImage({
            status,
            project,
            label,
            commit: attributes.commit?.hash?.slice(0, 7),
            time: timestamp ? relativeTime(timestamp) : undefined,
        }));
    } catch {
        await showMessage(action, "Error");
    }
}

async function showMessage(action: ButtonAction, title: string): Promise<void> {
    await action.setImage("");
    await action.setTitle(title);
}

// ── Press handling ───────────────────────────────────────────────────────────

/** Returns true when a deploy was triggered, so the caller can start fast polling. */
async function handlePressAction(
    pressAction: PressAction,
    action: ButtonAction,
    settings: DeploymentSettings,
): Promise<boolean> {
    const { serverId, siteId, siteName } = settings;

    switch (pressAction) {
        case "refresh":
            await refresh(action, settings);
            return false;

        case "open-forge":
            if (serverId && siteId) {
                await streamDeck.system.openUrl(`https://forge.laravel.com/servers/${serverId}/sites/${siteId}`);
            }
            return false;

        case "open-site":
            if (siteName) await streamDeck.system.openUrl(`https://${siteName}`);
            return false;

        case "deploy":
            if (serverId && siteId && globalToken && globalOrgSlug) {
                await fetch(`${FORGE_API}/orgs/${globalOrgSlug}/servers/${serverId}/sites/${siteId}/deployments`, {
                    method: "POST",
                    headers: { ...forgeHeaders(), "Content-Type": "application/json" },
                });
                await refresh(action, settings);
                return true;
            }
            return false;
    }
}

function forgeHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${globalToken}`, Accept: "application/json" };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function relativeTime(iso: string): string {
    const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;

    return `${Math.floor(hours / 24)}d ago`;
}

const STATUS_THEME: Record<DeploymentStatusKind, { bg: string; accent: string }> = {
    deployed: { bg: "#0d1f0f", accent: "#22c55e" },
    queued: { bg: "#1a1500", accent: "#eab308" },
    deploying: { bg: "#1a1500", accent: "#eab308" },
    failed: { bg: "#1f0d0d", accent: "#ef4444" },
};

function generateButtonImage(opts: {
    status: DeploymentStatusKind;
    project?: string;
    label?: string;
    commit?: string;
    time?: string;
}): string {
    const { bg, accent } = STATUS_THEME[opts.status];
    const statusLabel = opts.status[0].toUpperCase() + opts.status.slice(1);

    const lines = [svgText(30, statusLabel, accent, 20, 600)];

    const details = [opts.project, opts.label].filter((line): line is string => Boolean(line));
    const detailY = details.length === 2 ? [68, 88] : [80];
    details.forEach((line, i) => lines.push(svgText(detailY[i], truncate(line, 14), "#ffffff", 20, 500)));

    const meta = [opts.commit, opts.time].filter(Boolean).join(" · ");
    if (meta) lines.push(svgText(130, meta, "#aaaaaa", 16));

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144">
  <rect width="144" height="144" rx="18" fill="${bg}"/>
  <rect width="144" height="6" rx="3" fill="${accent}"/>
  ${lines.join("\n  ")}
</svg>`;

    return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function svgText(y: number, content: string, fill: string, size: number, weight?: number): string {
    const fontWeight = weight ? ` font-weight="${weight}"` : "";
    return `<text x="72" y="${y}" text-anchor="middle" fill="${fill}" font-size="${size}"${fontWeight}>${escapeXml(content)}</text>`;
}

function truncate(value: string, max: number): string {
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const XML_ESCAPES: Record<string, string> = {
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;",
};

function escapeXml(value: string): string {
    return value.replace(/[<>&'"]/g, char => XML_ESCAPES[char]);
}
