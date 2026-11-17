import { useMemo } from 'react';
import { phoneUrl, type DemoConfig } from './config';
import { createConnection } from './connection';
import { PhoneScreen } from './PhoneScreen';
import { ViewerScreen } from './ViewerScreen';

declare const __LAN_ADDRESSES__: string[];

export function App({ config, location }: { config: DemoConfig; location: URL }) {
  const connection = useMemo(() => createConnection(config, location), [config, location]);
  if (config.role === 'phone') {
    return <PhoneScreen tracker={{ ...connection, provider: 'auto', codec: 'binary' }} />;
  }
  const addresses = typeof __LAN_ADDRESSES__ === 'undefined' ? [] : __LAN_ADDRESSES__;
  return <ViewerScreen connection={connection} phoneUrls={addresses.map((a) => phoneUrl(location, a, config))} />;
}
