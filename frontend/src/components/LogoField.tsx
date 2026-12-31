import { isPale } from "./CompanyLogo";
import { useRef, useState } from "react";
import { toast } from "sonner";
import clsx from "clsx";
import { Camera, Download, ImageUp } from "lucide-react";
import { buttonClass } from "./ui";

/** The server keeps a logo in one spreadsheet cell, so it is scaled down until it fits. */
const MAX_CHARS = 45000;

/** The picture without its empty border (see-through or plain white). */
function trim(bitmap: ImageBitmap): HTMLCanvasElement {
  const full = document.createElement("canvas");
  full.width = bitmap.width; full.height = bitmap.height;
  const ctx = full.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, full.width, full.height);
  // white counts as empty only where white is the background (all four corners), so white artwork is kept
  const whiteBack = [0, full.width - 1, (full.height - 1) * full.width, full.height * full.width - 1]
    .every(p => data[p * 4 + 3] > 240 && data[p * 4] > 244 && data[p * 4 + 1] > 244 && data[p * 4 + 2] > 244);
  let left = full.width, top = full.height, right = -1, bottom = -1;
  for (let y = 0; y < full.height; y++) for (let x = 0; x < full.width; x++) {
    const i = (y * full.width + x) * 4;
    if (data[i + 3] < 16 || (whiteBack && data[i] > 244 && data[i + 1] > 244 && data[i + 2] > 244)) continue;
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
  }
  if (right < 0) return full; // nothing but background: leave it as it is
  const cut = document.createElement("canvas");
  cut.width = right - left + 1; cut.height = bottom - top + 1;
  cut.getContext("2d")!.drawImage(full, left, top, cut.width, cut.height, 0, 0, cut.width, cut.height);
  return cut;
}

async function toSmallImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const art = trim(bitmap);
  for (const side of [512, 384, 256, 192, 128, 96]) {
    const scale = Math.min(1, side / Math.max(art.width, art.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(art.width * scale));
    canvas.height = Math.max(1, Math.round(art.height * scale));
    const draw = canvas.getContext("2d")!;
    draw.imageSmoothingQuality = "high";
    draw.drawImage(art, 0, 0, canvas.width, canvas.height);
    for (const type of ["image/png", "image/webp"]) { // both keep transparency
      const data = canvas.toDataURL(type, 0.9);
      if (data.length <= MAX_CHARS) return data;
    }
  }
  throw new Error("That picture is too detailed to use as a logo.");
}

const action = "rounded-md text-xs font-semibold text-gold-200 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-gold-400";

/** Saves an uploaded logo as a file; an older logo that is only a web link opens in a new tab. */
export function LogoDownload({ logo, name, plain }: { logo: string; name: string; /** a text link instead of a button */ plain?: boolean }) {
  const type = /^data:image\/(\w+)/.exec(logo)?.[1];
  const file = `${name.replace(/[^\p{L}\p{N}]+/gu, "-") || "company"}-logo.${type === "jpeg" ? "jpg" : type}`;
  return (
    <a href={logo} {...(type ? { download: file } : { target: "_blank", rel: "noopener noreferrer" })} className={plain ? action : buttonClass("secondary", "sm")}>
      {plain ? "Download Logo" : <><Download className="h-3.5 w-3.5" /> Download Logo</>}
    </a>
  );
}

/** The logo tile is the upload control: click it or drop a picture on it. */
export default function LogoField({ value, name, onChange }: { value: string; name: string; onChange: (logo: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pick = async (file?: File) => {
    if (!file) return;
    try { onChange(await toSmallImage(file)); }
    catch (err) { toast.error(err instanceof Error && err.message.startsWith("That") ? err.message : "Could not read that picture."); }
  };
  return (
    <div className="flex items-center gap-4 pb-1"
      onDragOver={e => { e.preventDefault(); setOver(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={e => { e.preventDefault(); setOver(false); void pick(e.dataTransfer.files[0]); }}>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Logo file"
        onChange={e => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <button type="button" onClick={() => input.current?.click()} aria-label={value ? "Change logo" : "Upload logo"}
        className={clsx("group relative h-[72px] w-[72px] shrink-0 rounded-full bg-gradient-to-br from-gold-200 via-gold-400 to-gold-500/40 p-[1.5px] transition hover:scale-[1.04]",
          "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-400", over && "scale-105 shadow-[0_0_22px_rgb(216_189_130/0.55)]")}>
        <span className="grid h-full w-full place-items-center overflow-hidden rounded-full bg-forest-950" style={value ? { background: isPale(value) ? "#0f2a2e" : "#fff" } : undefined}>
          {value ? <img src={value} alt="Logo preview" referrerPolicy="no-referrer" className="h-full w-full object-contain p-1.5" />
            : <ImageUp aria-hidden className="h-6 w-6 text-gold-200/80" />}
        </span>
        <span aria-hidden className="absolute -bottom-0.5 -right-0.5 grid h-7 w-7 place-items-center rounded-full border-2 border-forest-950 bg-gradient-to-b from-gold-200 to-gold-400 text-forest-950 shadow-md">
          <Camera className="h-3.5 w-3.5" />
        </span>
      </button>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-white">Company Logo</div>
        <div className="text-xs text-white/50">{over ? "Drop It Here" : "Click or drop a PNG, JPG or WebP"}</div>
        {value && (
          <div className="mt-1.5 flex items-center gap-3">
            <button type="button" className={action} onClick={() => input.current?.click()}>Replace</button>
            <LogoDownload logo={value} name={name} plain />
            <button type="button" className={clsx(action, "!text-danger-300")} onClick={() => onChange("")}>Remove</button>
          </div>
        )}
      </div>
    </div>
  );
}
