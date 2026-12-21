import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    stack: 'Next.js 16.5.3 / React 19.3.1',
    node: process.version,
    arch: process.arch,
  });
}
