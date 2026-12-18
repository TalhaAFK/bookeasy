import { Global, Module } from '@nestjs/common';
import { ManageLinks } from './manage-links.service';

@Global()
@Module({ providers: [ManageLinks], exports: [ManageLinks] })
export class ManageLinksModule {}
