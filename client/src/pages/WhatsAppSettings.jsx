import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { whatsappApi } from "../api/endpoints";
import { ErrorState, PageLoader } from "../components/States";
import "../styles/pages/whatsapp.css";

const destination = String(import.meta.env.VITE_WHATSAPP_NUMBER ?? "").trim().replace(/^\+/, "");
const configured = /^[1-9]\d{1,14}$/.test(destination);
const queryKey = ["whatsapp-settings"];

function LinkNumber({ busy, run, onLinked }) {
  const [challenge, setChallenge] = useState(null);

  function requestCode(event) {
    event.preventDefault();
    const phone = event.currentTarget.elements.phone.value;
    run(async () => setChallenge(await whatsappApi.requestCode(phone)));
  }

  async function confirmCode() {
    try {
      await whatsappApi.confirm(challenge.challengeId);
    } catch (error) {
      if (error.status === 410) setChallenge(null);
      if (error.status === 409) {
        if (error.message === "This number is already linked.") {
          setChallenge(null);
          throw new Error(`${error.message} This number is unavailable. Try a different one.`);
        }
        throw new Error(`${error.message} If FoodHub has not received your code yet, check the sending number and try again shortly. If it still fails, start over.`);
      }
      throw error;
    }
    setChallenge(null);
    await onLinked();
  }

  if (!configured) {
    return <p role="alert">FoodHub’s WhatsApp number is unavailable. Please try again later.</p>;
  }

  if (!challenge) {
    return (
      <form className="wa-panel" onSubmit={requestCode}>
        <h2>Link your number</h2>
        <label className="field">
          <span>WhatsApp number with country code</span>
          <input type="tel" name="phone" autoComplete="tel" placeholder="+919876543210"
            required pattern="[+][1-9][0-9]{1,14}" title="Start with + and include the country code, without spaces."
            disabled={busy} />
        </label>
        <p>Include the + and country code, with no spaces. You’ll send a code from this number to verify it.</p>
        <button className="btn btn--ink" disabled={busy}>Get code</button>
      </form>
    );
  }

  const { code, expiresAt } = challenge;
  return (
    <section className="wa-panel">
      <h2>Send your code</h2>
      <p>Open WhatsApp and send this code to FoodHub from the number you entered. Then return here to confirm.</p>
      <div className="wa-code" role="status">
        <strong>{code}</strong>
        Expires <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString()}</time>
      </div>
      <div className="wa-actions">
        <a className="btn btn--ink" href={`https://wa.me/${destination}?text=${encodeURIComponent(code)}`}
          target="_blank" rel="noreferrer">Open WhatsApp ↗</a>
        <button className="btn btn--ghost" onClick={() => run(confirmCode)} disabled={busy}>I've sent it</button>
      </div>
      <button className="link-btn" disabled={busy} onClick={() => run(() => setChallenge(null))}>
        Start over
      </button>
    </section>
  );
}

function Preferences({ settings, busy, run, update, onEdit }) {
  const [changes, setChanges] = useState({});

  function toggle(key, checked) {
    onEdit();
    const next = { ...changes, [key]: checked };
    if (checked === settings[key]) delete next[key];
    setChanges(next);
  }

  function save(event) {
    event.preventDefault();
    run(async () => {
      update(await whatsappApi.save(changes));
      setChanges({});
    }, "Preferences saved.");
  }

  function unlink() {
    if (window.confirm("Unlink this WhatsApp number and turn off both message preferences?")) {
      run(async () => update(await whatsappApi.unlink()), "Number unlinked.");
    }
  }

  return (
    <section className="wa-panel">
      <div className="wa-actions">
        <h2>Linked · •••• {settings.phoneLast4}</h2>
        <button className="btn btn--ghost btn--sm" disabled={busy} onClick={unlink}>Unlink</button>
      </div>
      <p>To change your number, unlink it first.</p>
      <form onSubmit={save}>
        <fieldset disabled={busy}>
          <legend>Message preferences</legend>
          <label className="check">
            <input type="checkbox" checked={changes.orderUpdates ?? settings.orderUpdates}
              onChange={(e) => toggle("orderUpdates", e.target.checked)} />
            Send me order summaries and status updates.
          </label>
          <label className="check">
            <input type="checkbox" checked={changes.offers ?? settings.offers}
              onChange={(e) => toggle("offers", e.target.checked)} />
            Send me offers on WhatsApp.
          </label>
          <button className="btn btn--ink" disabled={!Object.keys(changes).length}>Save preferences</button>
        </fieldset>
      </form>
    </section>
  );
}

export default function WhatsAppSettings() {
  const client = useQueryClient();
  const { data, error, isFetching, refetch } = useQuery({
    queryKey, queryFn: whatsappApi.get, gcTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");

  function clearFeedback() {
    setFailure("");
    setMessage("");
  }

  async function run(action, success = "") {
    setBusy(true);
    clearFeedback();
    try {
      await action();
      setMessage(success);
    } catch (err) {
      setFailure(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (isFetching) return <PageLoader label="Loading WhatsApp settings" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;

  return (
    <div className="wrap wa-settings">
      <h1 className="display">WhatsApp settings</h1>
      <p>Linking and messages are optional. You can always check out without them.</p>
      {data.whatsapp.linked ? (
        <Preferences settings={data.whatsapp} busy={busy} run={run} onEdit={clearFeedback}
          update={(result) => client.setQueryData(queryKey, result)} />
      ) : (
        <LinkNumber busy={busy} run={run} onLinked={refetch} />
      )}
      {failure && <p className="form__error" role="alert">{failure}</p>}
      {message && <p role="status">{message}</p>}
      <p>Order messages are planned. FoodHub won’t send offers during the pilot.</p>
      <p>Send <strong>STOP</strong> to FoodHub on WhatsApp to turn off both choices, or <strong>STOP OFFERS</strong> for offers only.</p>
    </div>
  );
}
