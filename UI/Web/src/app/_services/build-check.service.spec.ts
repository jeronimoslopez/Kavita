import {DOCUMENT, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {TranslocoTestingModule} from '@jsverse/transloco';
import {ToastrService} from '@openng/ngx-toastr';
import {Subject} from 'rxjs';
import en from '../../assets/langs/en.json';
import {BuildCheckService, entryBundles, isNewBuild, scriptSrcs} from './build-check.service';
import {MessageHubService} from './message-hub.service';

const indexHtml = (main: string) => `<!doctype html><html><head><base href="/">
  <link rel="stylesheet" href="styles-ABCD1234.css"></head>
  <body><app-root></app-root>
  <script src="polyfills-POLY1234.js" type="module"></script>
  <script src="${main}" type="module"></script></body></html>`;

describe('build check helpers', () => {
  it('reads the hashed entry bundles of an index.html', () => {
    expect(entryBundles(scriptSrcs(indexHtml('main-K3J5FQ2A.js')))).toEqual(['main-K3J5FQ2A.js', 'polyfills-POLY1234.js']);
  });

  it('leaves out scripts that are not entry bundles, and paths and queries', () => {
    expect(entryBundles(['/assets/libs/epub.js', 'https://cdn.example/x.js', '/kavita/main-AB12.js?v=1', ''])).toEqual(['main-AB12.js']);
  });

  it('calls a build new only when both sides name bundles and they differ', () => {
    expect(isNewBuild(['main-A.js'], ['main-B.js'])).toBe(true);
    expect(isNewBuild(['main-A.js'], ['main-A.js'])).toBe(false);
    expect(isNewBuild([], ['main-B.js'])).toBe(false);
    expect(isNewBuild(['main-A.js'], [])).toBe(false);
  });
});

describe('BuildCheckService', () => {
  const connected = signal<boolean | undefined>(false);
  let toastr: {info: ReturnType<typeof vi.fn>};
  let taps: Subject<void>;
  let served: string;
  let fetchSpy: ReturnType<typeof vi.fn>;
  let reload: ReturnType<typeof vi.fn>;
  let scripts: HTMLScriptElement[];

  beforeEach(() => {
    connected.set(false);
    taps = new Subject<void>();
    toastr = {info: vi.fn(() => ({onTap: taps}))};
    served = indexHtml('main-OLD11111.js');
    fetchSpy = vi.fn(async () => new Response(served, {status: 200}));
    vi.stubGlobal('fetch', fetchSpy);
    reload = vi.fn();

    // The tab loaded the old build
    scripts = ['polyfills-POLY1234.js', 'main-OLD11111.js'].map(src => {
      const script = document.createElement('script');
      script.setAttribute('src', src);
      document.body.appendChild(script);
      return script;
    });

    const fakeDocument = new Proxy(document, {
      get: (target, key) => {
        if (key === 'location') return {reload};
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: {en},
          translocoConfig: {availableLangs: ['en'], defaultLang: 'en'},
          preloadLangs: true,
        }),
      ],
      providers: [
        {provide: DOCUMENT, useValue: fakeDocument},
        {provide: MessageHubService, useValue: {isConnectedSignal: connected}},
        {provide: ToastrService, useValue: toastr},
      ],
    });
  });

  afterEach(() => {
    scripts.forEach(script => script.remove());
    vi.unstubAllGlobals();
  });

  async function flush() {
    await new Promise(resolve => setTimeout(resolve));
  }

  async function reconnect() {
    connected.set(false);
    TestBed.tick();
    connected.set(true);
    TestBed.tick();
    await flush();
  }

  function start() {
    const service = TestBed.inject(BuildCheckService);
    connected.set(true);
    TestBed.tick();
    return service;
  }

  it('does not check on the first connection, which is the page load', async () => {
    start();
    await flush();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('offers nothing when the server still serves the build the tab loaded', async () => {
    start();
    await reconnect();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({cache: 'no-store'});
    expect(toastr.info).not.toHaveBeenCalled();
  });

  it('offers a refresh that stays until used when a reconnect finds a new build, once per build', async () => {
    start();
    served = indexHtml('main-NEW22222.js');
    await reconnect();

    expect(toastr.info).toHaveBeenCalledTimes(1);
    const [message, , options] = toastr.info.mock.calls[0];
    expect(message).toBe(en['build-check']['new-version']);
    expect(options).toMatchObject({disableTimeOut: true, closeButton: true});

    await reconnect();
    expect(toastr.info).toHaveBeenCalledTimes(1);

    taps.next();
    expect(reload).toHaveBeenCalledTimes(1);

    served = indexHtml('main-NEWER333.js');
    await reconnect();
    expect(toastr.info).toHaveBeenCalledTimes(2);
  });

  it('offers nothing when the server answers with an error or without bundles', async () => {
    start();
    fetchSpy.mockImplementationOnce(async () => new Response('Bad gateway', {status: 502}));
    await reconnect();
    served = '<html><body>Starting up</body></html>';
    await reconnect();
    fetchSpy.mockImplementationOnce(async () => { throw new TypeError('offline'); });
    await reconnect();

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(toastr.info).not.toHaveBeenCalled();
  });
});
