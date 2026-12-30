import { reuse } from 'everlight-engine/cpu'
import { serveWebCpuWorker } from 'everlight-engine/cpu/web'
import { residentWorker } from 'everlight-engine/worlds'
import './driver'

serveWebCpuWorker({ resident: residentWorker() }, reuse())
