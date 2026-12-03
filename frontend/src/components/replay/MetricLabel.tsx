import React from "react";
import { MetricHelpTooltip } from "./MetricHelpTooltip";
import { METRIC_GLOSSARY } from "./metricGlossary";

interface Props {
  glossaryKey: keyof typeof METRIC_GLOSSARY;
  labelOverride?: string;
}

export const MetricLabel: React.FC<Props> = ({ glossaryKey, labelOverride }) => {
  const entry = METRIC_GLOSSARY[glossaryKey];
  const term = labelOverride ?? entry?.term ?? String(glossaryKey);
  if (!entry) return <span>{term}</span>;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }}>
      <span>{term}</span>
      <MetricHelpTooltip title={entry.term} content={entry.explanation} />
    </span>
  );
};
