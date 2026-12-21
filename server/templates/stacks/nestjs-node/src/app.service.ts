import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getInfo() {
    return {
      service: process.env.APP_NAME || 'nestjs-app',
      stack: 'NestJS 12.7 / Node 26 LTS',
      timestamp: new Date().toISOString(),
    };
  }
}
