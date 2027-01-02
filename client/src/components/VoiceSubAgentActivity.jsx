import React, { memo } from "react";
import { AgentActivity } from "./AgentActivity";

export const VoiceSubAgentActivity = memo(({ block, onCancel }) => (
  <AgentActivity {...block} latest={block.latest_event}
    onStop={onCancel && (() => onCancel(block.job_id))} />
));

VoiceSubAgentActivity.displayName = "VoiceSubAgentActivity";
export default VoiceSubAgentActivity;
