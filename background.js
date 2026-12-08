import { createService } from './lib/service.js';

const service = createService(chrome);
service.start();
