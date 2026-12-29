import { describe, expect, it } from 'vitest';
import { parsePairHash, parseQrPayloadContent } from './qr-parser';

describe('parseQrPayloadContent & parsePairHash', () => {
  it('parses unified 2-mode #pair=<code>&mode=lan|public hash and URLs', () => {
    expect(parsePairHash('#pair=123456&mode=lan')).toEqual({
      pairingCode: '123456',
      mode: 'lan',
    });
    expect(parsePairHash('#pair=654321&mode=public')).toEqual({
      pairingCode: '654321',
      mode: 'public',
    });
    expect(parsePairHash('#pair=111222')).toEqual({
      pairingCode: '111222',
    });
    expect(parsePairHash('#other=1')).toBeNull();

    expect(
      parseQrPayloadContent(
        'http://192.168.1.231:3100/#pair=123456&mode=lan',
        'http://192.168.1.231:3100',
      ),
    ).toEqual({
      endpoint: 'http://192.168.1.231:3100',
      pairingCode: '123456',
      mode: 'lan',
    });

    expect(
      parseQrPayloadContent(
        'https://pa.example.com/mac/#pair=456789&mode=public',
        'https://pa.example.com/mac',
      ),
    ).toEqual({
      endpoint: 'https://pa.example.com/mac',
      pairingCode: '456789',
      mode: 'public',
    });
  });

  it('parses URL #pair=xxxxxx format and preserves public endpoint under http', () => {
    const res = parseQrPayloadContent(
      'http://192.168.1.231:3100/#pair=123456',
      'http://192.168.1.231:3100',
    );
    expect(res).toEqual({
      endpoint: 'http://192.168.1.231:3100',
      pairingCode: '123456',
    });
  });

  it('parses legacy JSON QR payloads', () => {
    const res = parseQrPayloadContent(
      JSON.stringify({ endpoint: 'https://pa.example.com', pairingCode: '654321' }),
      'https://pa.example.com',
    );
    expect(res).toEqual({
      endpoint: 'https://pa.example.com',
      pairingCode: '654321',
    });
  });

  it('preserves HTTPS gateway origin when scanning a LAN/private IP QR inside an HTTPS browser tab', () => {
    for (const lanUrl of [
      'http://192.168.1.231:3100/#pair=112233',
      'http://10.37.38.97:3100/#pair=112233',
      'http://172.16.0.5:3100/#pair=112233',
      'http://127.0.0.1:3100/#pair=112233',
      'http://localhost:3100/#pair=112233',
    ]) {
      expect(parseQrPayloadContent(lanUrl, 'https://pa.example.com')).toEqual({
        endpoint: 'https://pa.example.com',
        pairingCode: '112233',
      });
    }
  });

  it('keeps scanned public HTTPS endpoint even when scanned from another HTTPS origin', () => {
    expect(
      parseQrPayloadContent('https://gateway-b.example.com/#pair=998877', 'https://gateway-a.example.com'),
    ).toEqual({
      endpoint: 'https://gateway-b.example.com',
      pairingCode: '998877',
    });
  });

  it('preserves subpath prefix in scanned URL and in current HTTPS gateway fallback', () => {
    expect(
      parseQrPayloadContent(
        'https://proxy.example.com/pocket-agent/#pair=246810',
        'https://proxy.example.com/pocket-agent',
      ),
    ).toEqual({
      endpoint: 'https://proxy.example.com/pocket-agent',
      pairingCode: '246810',
    });

    expect(
      parseQrPayloadContent(
        'http://192.168.1.231:3100/#pair=135790',
        'https://proxy.example.com/tools/pagt',
      ),
    ).toEqual({
      endpoint: 'https://proxy.example.com/tools/pagt',
      pairingCode: '135790',
    });
  });

  it('throws descriptive error when URL lacks #pair=6-digit code', () => {
    expect(() =>
      parseQrPayloadContent('http://192.168.1.231:3100/', 'https://pa.example.com'),
    ).toThrow(/#pair=123456/);
  });
});
