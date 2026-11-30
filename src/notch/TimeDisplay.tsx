import { memo, useEffect, useState } from "react";
import { dateLocale, useT } from "../i18n";
import { formatLocalClock, msUntilNextMinute } from "./utils";

export const TimeDisplay = memo(function TimeDisplay({ hour12 }: { hour12: boolean }) {
  useT();
  const locale = dateLocale();
  const [text, setText] = useState(() => formatLocalClock(new Date(), hour12, locale));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      const now = new Date();
      setText(formatLocalClock(now, hour12, locale));
      timer = setTimeout(sync, msUntilNextMinute(now));
    };
    sync();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [hour12, locale]);

  return <>{text}</>;
});
