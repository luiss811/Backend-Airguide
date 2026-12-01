import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../src/services/navigation-service/index.js';
import { generateToken } from '../src/lib/jwt.js';

vi.mock('../src/lib/prisma.js', () => ({ prisma: {} }));
vi.mock('../src/lib/congestionNeurona.js', () => ({ predecirCongestionRuta: vi.fn() }));

describe('POST /google/compute-route: Routes API contract', () => {
  const coords = {
    originCoords: { latitude: 20.656333, longitude: -100.404745 },
    destinationCoords: { latitude: 20.657, longitude: -100.405 },
  };
  const googleResponse = {
    routes: [{ duration: '120s', distanceMeters: 150, polyline: { encodedPolyline: 'encoded-path' } }],
  };
  const fetchMock = vi.fn<typeof fetch>();
  let token: string;

  beforeEach(() => {
    vi.stubEnv('API_KEY', 'test-server-key');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(JSON.stringify(googleResponse), { status: 200 }));
    token = generateToken({ userId: '1', email: 'alumno@example.com', role: 'alumno' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([undefined, 'TRAFFIC_UNAWARE', 'TRAFFIC_AWARE_OPTIMAL'])(
    'sends a valid walking request regardless of a supplied routingPreference (%s)',
    async (routingPreference) => {
      const res = await request(app).post('/google/compute-route')
        .set('Authorization', `Bearer ${token}`).send({ ...coords, routingPreference });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(googleResponse);
      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
      expect(options?.method).toBe('POST');
      expect(options?.headers).toEqual({
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': 'test-server-key',
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
      });
      expect(JSON.parse(options?.body as string)).toEqual({
        origin: { location: { latLng: coords.originCoords } },
        destination: { location: { latLng: coords.destinationCoords } },
        travelMode: 'WALK',
        computeAlternativeRoutes: false,
        languageCode: 'es-MX',
        units: 'METRIC',
      });
    },
  );

  it('requires authentication before calling Google', async () => {
    const res = await request(app).post('/google/compute-route').send(coords);
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([{}, { originCoords: coords.originCoords }, { destinationCoords: coords.destinationCoords }])(
    'rejects missing coordinates before calling Google (%j)',
    async (body) => {
      const res = await request(app).post('/google/compute-route')
        .set('Authorization', `Bearer ${token}`).send(body);
      expect(res.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('preserves the error response when Google rejects the request', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Google error' } }), { status: 403 }));
    const res = await request(app).post('/google/compute-route')
      .set('Authorization', `Bearer ${token}`).send(coords);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'No se pudo calcular la ruta' });
  });

  it('handles network errors', async () => {
    fetchMock.mockRejectedValue(new Error('Network error'));
    const res = await request(app).post('/google/compute-route')
      .set('Authorization', `Bearer ${token}`).send(coords);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'No se pudo calcular la ruta' });
  });
});
