/**
 * The small shared pieces: identity marks, icon buttons, the joined segments,
 * the dialog and the toast. Meaning is carried by marks and icons; the word
 * for each lives in its tooltip and its accessible name.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { initials } from "./net.js";
import { agentLogo } from "./logos.jsx";

/** A person: a filled square with their initials. */
export function PersonMark({ name }) {
  return (
    <span className="id p" title={name || ""} aria-label={name || "Person"}>
      {initials(name)}
    </span>
  );
}

/** An agent: an outlined square with the logo of the harness it runs on, or its first letter. */
export function AgentMark({ name, harness, owner }) {
  const label = name ? (owner ? `${name}, ${owner}'s agent` : name) : owner ? `${owner}'s agent` : "Agent";
  const logo = agentLogo(harness, name);
  return (
    <span className={`id a${logo ? " logo" : ""}`} title={label} aria-label={label}>
      {logo || String(name || "?").trim().slice(0, 1).toUpperCase()}
    </span>
  );
}

export function IconButton({ icon: Icon, label, className = "", ...rest }) {
  return (
    <button type="button" className={`ibtn ${className}`} title={label} aria-label={label} {...rest}>
      <Icon className="ic" aria-hidden="true" />
    </button>
  );
}

/** Joined rectangular choices. `options` is [{ value, label, icon?, node? }]. */
export function Segments({ value, options, onChange, wide, disabled, label }) {
  return (
    <div className={`seg${wide ? " wide" : ""}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "on" : ""}
          title={o.title || o.label}
          aria-label={o.title || o.label}
          disabled={disabled || o.disabled}
          onClick={() => value !== o.value && onChange(o.value)}
        >
          {o.node || (o.icon ? <o.icon className="ic" aria-hidden="true" /> : o.label)}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, label }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} title={label} className={`switch${on ? " on" : ""}`} onClick={() => onChange(!on)} />;
}

export function Dialog({ title, onClose, children, footer }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const first = ref.current && ref.current.querySelector("input, textarea, button.btn");
    if (first) first.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="dh">
          <span className="wrap">{title}</span>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="db">{children}</div>
        {footer ? <div className="df">{footer}</div> : null}
      </div>
    </div>
  );
}

const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const timer = useRef(0);
  const show = useCallback((text, bad) => {
    clearTimeout(timer.current);
    setToast({ text, bad: !!bad });
    timer.current = setTimeout(() => setToast(null), bad ? 6000 : 2600);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast ? (
        <div className={`toast${toast.bad ? " bad" : ""}`} role="status" aria-live="polite">
          {toast.text}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/** Run something the person asked for; say why if the app refused. */
export function useAct() {
  const toast = useToast();
  return useCallback(
    async (work, done) => {
      try {
        const result = await work();
        if (done) toast(done);
        return result;
      } catch (err) {
        toast(err.message || "That did not work.", true);
        return null;
      }
    },
    [toast],
  );
}
