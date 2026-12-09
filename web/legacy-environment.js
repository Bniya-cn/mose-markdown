import Raphael from 'raphael'
import underscore from 'underscore'
import 'flowchart.js'

// The upstream sequence renderer uses browser globals in its distribution build.
globalThis.Raphael = Raphael
globalThis._ = underscore
