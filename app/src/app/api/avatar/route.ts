// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { type NextRequest, NextResponse } from 'next/server';

import { generateAvatarSvg, parseAvatarSize } from '@/lib/avatar';

/**
 * An avatar drawn from the initials of a name, as an SVG image.
 *
 * GET /api/avatar?name=Anna%20Bianchi&size=200
 *
 * The answer depends only on the name and the size: the route reads no
 * database and contacts no third party. Other query parameters are ignored,
 * including the ones links from older releases may still carry.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const name = searchParams.get('name') || 'User';
  const size = parseAvatarSize(searchParams.get('size'));
  return new NextResponse(generateAvatarSvg(name, size), {
    headers: {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
      ...CORS_HEADERS,
    },
  });
}
