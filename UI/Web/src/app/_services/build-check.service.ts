import {DOCUMENT, effect, inject, Injectable, untracked} from '@angular/core';
import {TranslocoService} from '@jsverse/transloco';
import {ToastrService} from '@openng/ngx-toastr';
import {take} from 'rxjs';
import {MessageHubService} from './message-hub.service';

/** The entry bundles Angular writes into index.html with a content hash, such as main-K3J5FQ2A.js */
const ENTRY_BUNDLE = /^(main|polyfills|scripts)-[A-Za-z0-9]+\.js$/;

/** The hashed entry bundles a list of script srcs names, by file name, sorted */
export function entryBundles(srcs: Iterable<string>): string[] {
  const names = new Set<string>();
  for (const src of srcs) {
    const name = src.split(/[?#]/)[0].split('/').pop() ?? '';
    if (ENTRY_BUNDLE.test(name)) names.add(name);
  }
  return [...names].sort();
}

/** The srcs of an index.html's script tags */
export function scriptSrcs(html: string): string[] {
  return Array.from(html.matchAll(/<script\b[^>]*\ssrc=["']([^"']+)["']/gi), match => match[1]);
}

/**
 * Whether the server serves other entry bundles than the tab loaded. A list without any, such as a dev build or an
 * error page, says nothing about the build
 */
export function isNewBuild(loaded: readonly string[], served: readonly string[]): boolean {
  if (loaded.length === 0 || served.length === 0) return false;
  return loaded.join(' ') !== served.join(' ');
}

/**
 * Offers a refresh when the server was redeployed while this tab stayed open. VersionService only does that when the
 * server's version number changes, and a fork build keeps the upstream number, so this compares the hashed bundles
 * index.html loads instead. A deploy restarts the server, so the check runs each time the SignalR connection comes
 * back
 */
@Injectable({
  providedIn: 'root'
})
export class BuildCheckService {

  private readonly document = inject(DOCUMENT);
  private readonly messageHub = inject(MessageHubService);
  private readonly toastr = inject(ToastrService);
  private readonly transloco = inject(TranslocoService);

  private readonly loaded = entryBundles(Array.from(this.document.scripts, script => script.getAttribute('src') ?? ''));
  private wasConnected = false;
  /** The served bundles already offered, so one deploy is offered once */
  private offered: string | null = null;

  constructor() {
    effect(() => {
      const connected = this.messageHub.isConnectedSignal() === true;
      if (!connected) return;
      // The first connection is the page load itself
      if (!this.wasConnected) {
        this.wasConnected = true;
        return;
      }
      untracked(() => this.check());
    });
  }

  /** Reads index.html as the server serves it now and offers a refresh when its bundles changed */
  async check(): Promise<void> {
    let served: string[];
    try {
      const response = await fetch(this.document.baseURI, {cache: 'no-store', credentials: 'same-origin'});
      if (!response.ok) return;
      served = entryBundles(scriptSrcs(await response.text()));
    } catch {
      return;
    }

    const signature = served.join(' ');
    if (!isNewBuild(this.loaded, served) || this.offered === signature) return;
    this.offered = signature;
    this.transloco.selectTranslate('build-check.new-version').pipe(take(1)).subscribe(message => {
      const toast = this.toastr.info(message, '', {disableTimeOut: true, closeButton: true, tapToDismiss: true});
      toast.onTap.pipe(take(1)).subscribe(() => this.document.location.reload());
    });
  }
}
