import { ChangeDetectionStrategy, Component, HostListener, input, output } from '@angular/core';

@Component({
  selector: 'app-pwa-install-modal',
  standalone: true,
  template: `
    @if (open()) {
      <div
        class="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pwa-install-modal-title"
        (click)="onClose()"
      >
        <div
          class="bg-slate-900 border border-emerald-500/40 rounded-2xl max-w-sm w-full p-5 shadow-2xl shadow-black/90 flex flex-col gap-3.5"
          (click)="$event.stopPropagation()"
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2 text-emerald-400">
              <span class="text-xl leading-none" aria-hidden="true">📲</span>
              <h3 id="pwa-install-modal-title" class="font-bold text-white text-base">
                Install Bikepack Navigator
              </h3>
            </div>
            <button
              type="button"
              (click)="onClose()"
              aria-label="Close install guide"
              class="text-slate-400 hover:text-white text-lg leading-none p-1 transition cursor-pointer"
            >
              ✕
            </button>
          </div>

          @if (isIOS()) {
            <p class="text-xs text-slate-300 leading-relaxed">
              Follow these quick steps in Safari on your iPhone or iPad:
            </p>
            <ol class="text-xs text-slate-300 space-y-2.5 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
              <li class="flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">1</span>
                <span>Tap the <strong class="text-white">Share</strong> button <span class="font-mono text-emerald-400">⎋</span> at the bottom of Safari.</span>
              </li>
              <li class="flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">2</span>
                <span>Scroll down and tap <strong class="text-white">Add to Home Screen</strong> <span class="font-mono text-emerald-400">⊞</span>.</span>
              </li>
              <li class="flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">3</span>
                <span>Tap <strong class="text-white">Add</strong> in the top-right corner.</span>
              </li>
              <li class="flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">4</span>
                <span>Launch from your <strong class="text-white">Home Screen</strong> to activate Keep Screen Awake!</span>
              </li>
            </ol>
          } @else {
            <p class="text-xs text-slate-300 leading-relaxed">
              Install the app to enable continuous screen power on your handlebars:
            </p>
            <ol class="text-xs text-slate-300 space-y-2.5 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
              <li class="flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">1</span>
                <span>Look for the <strong class="text-white">Install</strong> icon (⊕ or ⬇️) in your browser's address bar.</span>
              </li>
              <li class="flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">2</span>
                <span>Or click the browser menu (<strong class="text-white font-mono">⋮</strong>) and select <strong class="text-white">Install Bikepack Navigator</strong>.</span>
              </li>
              <li class="flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">3</span>
                <span>Open the installed app to unlock screen wake lock and full offline mode.</span>
              </li>
            </ol>
          }

          <div class="flex items-center justify-end pt-2 border-t border-slate-800">
            <button
              type="button"
              (click)="onClose()"
              class="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition shadow-lg shadow-emerald-950 cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents'
  }
})
export class PwaInstallModalComponent {
  readonly open = input<boolean>(false);
  readonly isIOS = input<boolean>(false);
  readonly close = output<void>();

  @HostListener('window:keydown.escape')
  handleEscape(): void {
    if (this.open()) {
      this.onClose();
    }
  }

  onClose(): void {
    this.close.emit();
  }
}
