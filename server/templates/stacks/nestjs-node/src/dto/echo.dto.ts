import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateAuditEntryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  action!: string;
}
