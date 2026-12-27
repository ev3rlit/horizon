/** Black sand under volumetric clouds, with temporal reconstruction over moving water. */
import { makeShore } from './shore'

export default makeShore({ ground: true, resolve: 'temporal' })
