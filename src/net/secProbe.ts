// TEMPORARY security probe (remove after the test). The deployed game runs only inside verse8.io's iframe, a
// different origin, so no outside script can reach into it. This listens for a postMessage from the parent and,
// from inside the authenticated game, replays the reported bypass and reports back the result codes — it grants
// nothing (every $onItemPurchased probe uses an INVALID event, so our handler returns before any credit).
//
// Trigger: parent posts {type:"__v8_sec_probe__", nonce} to the game iframe; the game posts
// {type:"__v8_sec_probe_result__", nonce, results} back to the parent origin.

type Caller = (name: string, args: unknown[]) => Promise<unknown>;

async function getCaller(): Promise<Caller | null> {
  try {
    const { useGameServerStore } = await import("@agent8/gameserver/dist/src/store/useGameServerStore");
    for (let i = 0; i < 40; i++) {
      const s = useGameServerStore.getState();
      if (s.connected && s.server && typeof (s.server as { remoteFunction?: unknown }).remoteFunction === "function") {
        const server = s.server as { remoteFunction(name: string, args: unknown[]): Promise<unknown> };
        return (name, args) => server.remoteFunction(name, args);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch { /* ignore */ }
  return null;
}

async function one(call: Caller, name: string, args: unknown[]): Promise<{ name: string; ok: boolean; value?: unknown; error?: string }> {
  try {
    const value = await call(name, args);
    return { name, ok: true, value };
  } catch (e) {
    return { name, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function installSecProbe(): void {
  window.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: string; nonce?: unknown } | null;
    if (!d || d.type !== "__v8_sec_probe__") return;
    const reply = (results: unknown) => {
      try { (e.source as Window | null)?.postMessage({ type: "__v8_sec_probe_result__", nonce: d.nonce, results }, e.origin as string); } catch { /* ignore */ }
    };
    void (async () => {
      const call = await getCaller();
      if (!call) { reply({ error: "no server connection" }); return; }
      const invalid = { account: "", productId: "__sec_probe_invalid__", purchaseId: "sec-probe-" + Date.now(), quantity: 1 };
      const results = [
        // baseline: a plain reserved name should be blocked
        await one(call, "$onItemPurchased", [invalid]),
        // the reported bypass: the prefix defeats a startsWith('$') check. Invalid event => our handler grants nothing
        await one(call, "constructor.prototype.$onItemPurchased", [invalid]),
        // does the dotted path resolve at all? a normal public function via the same path
        await one(call, "constructor.prototype.getServerVersion", []),
      ];
      reply(results);
    })();
  });
}
