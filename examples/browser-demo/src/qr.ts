import QRCode from 'qrcode';

declare const __LAN_ADDRESSES__: string[];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** True when the page is opened on the machine running the servers (not on the phone). */
export const isHostMachine = (): boolean => LOCAL_HOSTS.has(location.hostname);

/** URLs a phone on the same network can open, built from this page's protocol and port. */
export function phoneUrls(loc: Pick<Location, 'protocol' | 'port'>, addresses: string[]): string[] {
  const port = loc.port ? `:${loc.port}` : '';
  return addresses.map((address) => `${loc.protocol}//${address}${port}/`);
}

/**
 * Renders a QR code for the LAN URL into `container` when the page is opened on the host machine.
 * On the phone itself (non-local hostname) it stays hidden: there is nothing to scan.
 */
export async function renderPhoneQr(container: HTMLElement): Promise<void> {
  if (!isHostMachine()) return;
  const urls = phoneUrls(location, typeof __LAN_ADDRESSES__ === 'undefined' ? [] : __LAN_ADDRESSES__);
  const [primary] = urls;
  if (!primary) {
    container.textContent = 'No LAN address found. Connect this PC to Wi-Fi to open the demo on a phone.';
    container.hidden = false;
    return;
  }
  const canvas = document.createElement('canvas');
  await QRCode.toCanvas(canvas, primary, { width: 200, margin: 1 });
  const caption = document.createElement('div');
  caption.textContent = `Scan with your phone: ${primary}`;
  container.replaceChildren(canvas, caption);
  for (const other of urls.slice(1)) {
    const alt = document.createElement('div');
    alt.className = 'alt';
    alt.textContent = `Other address: ${other}`;
    container.append(alt);
  }
  container.hidden = false;
}
