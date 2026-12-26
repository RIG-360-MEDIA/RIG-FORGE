import css from './coworkers.module.css'

/** How a person gets the Forge add-on into their Chrome. Done once; the code comes after it. */
export default function GetAddOn({ open = false }: { open?: boolean }) {
  return (
    <details open={open} className="text-sm">
      <summary className="min-h-[40px] cursor-pointer py-2 font-medium">First time? Put the add-on in Chrome</summary>
      <ol className="flex list-decimal flex-col gap-2 pl-5">
        <li><a className={css.text} href="/api/coworkers/computers/add-on" download>Download the add-on</a>. Right-click the file and choose Extract All. Keep that folder.</li>
        <li>In Chrome, open <span className="select-all font-mono text-[13px]">chrome://extensions</span> and switch on Developer mode, top right.</li>
        <li>Press Load unpacked and choose the folder.</li>
        <li>Press the puzzle piece beside the address bar, then Forge Coworkers. It asks for a code from here.</li>
      </ol>
    </details>
  )
}
