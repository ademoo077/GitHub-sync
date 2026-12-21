import { Body, Controller, Get, Post } from '@nestjs/common';
import { AppService } from './app.service';
import { CreateAuditEntryDto } from './dto/echo.dto';

@Controller('api/v1')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('info')
  getInfo() {
    return this.appService.getInfo();
  }

  @Post('audit')
  recordAudit(@Body() dto: CreateAuditEntryDto) {
    return {
      accepted: true,
      action: dto.action,
      timestamp: new Date().toISOString(),
    };
  }
}
