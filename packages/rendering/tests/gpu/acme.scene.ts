/** The scene of the foundation with a package from outside added to it. */
import { render } from '@everlight/rendering'
import { acmeHost, kit } from './acme'
import base, { document as whole } from './foundation.scene'

export default {
  ...base,
  modules: [...base.modules!, acmeHost],
  document: render.define('acme', whole, kit),
}
