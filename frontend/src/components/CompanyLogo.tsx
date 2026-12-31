import { useState } from "react";
import clsx from "clsx";

/** True for a light logo on a see-through background, which needs a dark tile to be seen. */
export function isPale(source: HTMLImageElement | string): boolean {
  let image = source;
  if (typeof image === "string") {
    // the preview passes the picture as text: decode it from the already-loaded copy, if the browser has it
    const copy = new Image();
    copy.src = image;
    if (!copy.complete) return false;
    image = copy;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, 32, 32);
    const { data } = ctx.getImageData(0, 0, 32, 32);
    let seen = 0, light = 0, clear = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 40) { clear++; continue; }
      seen++;
      if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] > 205) light++;
    }
    return clear > 100 && seen > 0 && light / seen > 0.7;
  } catch {
    return false; // a picture from another website cannot be inspected
  }
}

/**
 * A company's logo, whole and readable: on a white tile (most logos are drawn for light paper, and dark
 * ones vanish on the dark theme) and never cropped. Without a logo, or if it cannot load, the initial.
 */
export default function CompanyLogo({ logo, name, className }: { logo?: string; name: string; /** size and corner radius */ className: string }) {
  const [broken, setBroken] = useState("");
  const show = Boolean(logo) && broken !== logo;
  const [pale, setPale] = useState(false);
  return (
    <span style={show ? { backgroundColor: pale ? "#0f2a2e" : "#fff" } : undefined} className={clsx("grid shrink-0 place-items-center overflow-hidden ring-1 ring-gold-400/40", show ? "" : "bg-gold-400/15 font-semibold text-gold-200", className)}>
      {show ? <img src={logo} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(logo!)} onLoad={e => setPale(isPale(e.currentTarget))} className="h-full w-full object-contain p-[7%]" />
        : <span aria-hidden>{name.charAt(0).toUpperCase()}</span>}
    </span>
  );
}
