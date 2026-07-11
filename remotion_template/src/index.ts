import {registerRoot} from 'remotion';
import './fonts'; // side-effect: load the real type families (gates render via delayRender)
import {RemotionRoot} from './Root';

registerRoot(RemotionRoot);
