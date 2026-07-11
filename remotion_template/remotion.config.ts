import {Config} from '@remotion/cli/config';

// Opaque renders use JPEG frames (fast). The Python bridge overrides image format
// to PNG and sets a transparent codec (ProRes 4444) for the alpha overlay mode.
Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
Config.setConcurrency(null); // let Remotion auto-pick based on cores
