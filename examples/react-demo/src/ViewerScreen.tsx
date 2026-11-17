import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { usePoseViewer, type ConnectionOptions } from '@mpu-movil/react';
import { Cube, Readout } from './CubeView';

/** QR code for one phone URL, rendered to a data URL. */
function PhoneQr({ url }: { url: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(url, { width: 200, margin: 1 })
      .then((data) => live && setSrc(data))
      .catch(() => undefined); // the URL is still shown as text
    return () => {
      live = false;
    };
  }, [url]);
  return (
    <figure className="qr">
      {src && <img src={src} alt={`QR code for ${url}`} width={200} height={200} />}
      <figcaption>{url}</figcaption>
    </figure>
  );
}

/** PC side: shows where to open the phone page and mirrors every connected phone. */
export function ViewerScreen({ connection, phoneUrls }: { connection: ConnectionOptions; phoneUrls: string[] }) {
  const { status, devices, error } = usePoseViewer(connection);
  return (
    <main>
      <h1>mpu-movil: PC viewer</h1>
      {phoneUrls.length > 0 ? (
        <section className="qrs" aria-label="Open on your phone">
          {phoneUrls.map((url) => (
            <PhoneQr key={url} url={url} />
          ))}
        </section>
      ) : (
        <p className="hint">No LAN address found. Connect this PC to Wi-Fi to open the demo on a phone.</p>
      )}
      <p className="status">
        Viewer: {status}
        {error ? ` (last error: ${String(error)})` : ''}
      </p>
      {devices.length === 0 && <p className="hint">Waiting for a phone…</p>}
      <div className="devices">
        {devices.map((d) => {
          const { x, y, z, w } = d.orientation;
          return (
            <section key={d.deviceId} className="device" data-testid="device" data-device-id={d.deviceId} data-quaternion={`${x},${y},${z},${w}`}>
              <h2>{d.deviceId.slice(0, 8)}</h2>
              <Cube orientation={d.orientation} />
              <Readout euler={d.euler} />
            </section>
          );
        })}
      </div>
    </main>
  );
}
