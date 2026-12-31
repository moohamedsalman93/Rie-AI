import React, { useEffect, useState } from "react";
import { personalRequest } from "../../services/chatApi";

const field = "rounded-lg border border-white/10 bg-black/30 p-2 text-sm text-neutral-100";
const button = "px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 text-sm";

export default function PersonalSettings() {
  const [options, setOptions] = useState(null);
  const [facts, setFacts] = useState([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState(null);

  async function run(action) {
    setBusy(true);
    setStatus("");
    try { await action(); }
    catch (error) { setStatus(error.message); }
    finally { setBusy(false); }
  }

  function load() {
    return run(async () => {
      const data = await personalRequest();
      setOptions(data.settings);
      setFacts(data.facts);
      setDraft(null);
    });
  }
  useEffect(() => { load(); }, []);

  function change(key, value) {
    setStatus("");
    setOptions(previous => ({ ...previous, [key]: value }));
  }

  function update(fact, remove = false) {
    return run(async () => {
      await personalRequest("/facts/" + encodeURIComponent(fact.key),
        remove ? "DELETE" : "PUT", remove ? undefined : { content: fact.content, category: fact.category });
      setFacts(items => remove ? items.filter(item => item.key !== fact.key)
        : items.map(item => item.key === fact.key ? fact : item));
      setDraft(null);
      setStatus(remove ? "Memory deleted. Chat history is unchanged." : "Memory updated.");
    });
  }

  return <section className="premium-card rounded-xl p-5 space-y-4 text-neutral-200">
    <h3 className="font-semibold">Personal assistant</h3>
    {options && <>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={options.learn} onChange={e => change("learn", e.target.checked)} />
        Learn profile details from direct statements
      </label>
      <p className="text-xs text-neutral-400">Recognizes short statements like “My name is Sam” or “I prefer concise replies”. You can also ask Rie to remember a fact explicitly. Relevant saved facts may be sent to your selected model.</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={options.history} onChange={e => change("history", e.target.checked)} />
        Reference related messages from earlier chats
      </label>
      <p className="text-xs text-neutral-400">Up to three matching user messages may be shared with your model. Deleting a saved memory leaves the original chat intact.</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={options.daily} onChange={e => change("daily", e.target.checked)} />
        Run a daily task in Agent mode
      </label>
      {options.daily && <>
        <input aria-label="Daily task time" type="time" className={field} value={options.time} onChange={e => change("time", e.target.value)} />
        <textarea aria-label="Daily task" className={field + " w-full"} maxLength={1200} rows={3} value={options.task} onChange={e => change("task", e.target.value)} />
        <p className="text-xs text-neutral-400">Uses local time and enabled agent tools. If Rie is closed, it runs when reopened later that day. Results appear in a new chat and notification.</p>
      </>}
      <button type="button" className={button} disabled={busy || !options.time || !options.task.trim()} onClick={() => run(async () => {
        await personalRequest("/settings", "PUT", options);
        setStatus("Assistant preferences saved.");
      })}>Save assistant preferences</button>
    </>}
    <div role="status" className="text-xs">{status}</div>
    <div className="flex items-center justify-between border-t border-white/10 pt-4">
      <h4 className="text-sm font-semibold">Saved memories ({facts.length})</h4>
      <button type="button" className={button} disabled={busy} onClick={load}>Reload</button>
    </div>
    {facts.length > 0 && <input className={field + " w-full"} placeholder="Search saved memories" value={query} onChange={e => setQuery(e.target.value)} />}
    <div className="max-h-72 overflow-auto divide-y divide-white/10">
      {facts.filter(f => f.content.toLowerCase().includes(query.toLowerCase())).map(f =>
        <div key={f.key} className="py-3 space-y-2 text-sm">
          <div className="text-xs text-neutral-400">{f.category}</div>
          {draft?.key === f.key ? <>
            <textarea className={field + " w-full"} value={draft.content} onChange={e => setDraft({ ...draft, content: e.target.value })} />
            <button type="button" className={button} disabled={busy || !draft.content.trim()} onClick={() => update(draft)}>Save correction</button>
            <button type="button" className={button} onClick={() => setDraft(null)}>Cancel</button>
            <button type="button" className={button + " text-red-300"} disabled={busy} onClick={() => update(f, true)}>Delete memory</button>
          </> : <button type="button" className="w-full text-left break-words hover:text-emerald-300" onClick={() => setDraft(f)}>{f.content} <span className="text-xs text-neutral-400">· Edit or forget</span></button>}
        </div>)}
    </div>
  </section>;
}
