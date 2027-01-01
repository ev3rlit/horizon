import * as cpu from 'everlight-engine/cpu/node'
import * as field from 'everlight-engine/field'
cpu.serveNodeCpuWorker({ execution: field.transportWorker })
