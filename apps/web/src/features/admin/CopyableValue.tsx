"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";

export function CopyableValue({ value, label = "Değeri kopyala" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const short = value.length > 28 ? `${value.slice(0, 12)}…${value.slice(-10)}` : value;
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { setCopied(false); }
  }
  return <div className="admin-copy-value">
    <code title={value}>{short}</code>
    <button type="button" onClick={copy} aria-label={label} title={label}>{copied ? <Check size={14}/> : <Copy size={14}/>}<span>{copied ? "Kopyalandı" : "Kopyala"}</span></button>
    <details><summary>Detay</summary><code className="admin-copy-full">{value}</code></details>
  </div>;
}
