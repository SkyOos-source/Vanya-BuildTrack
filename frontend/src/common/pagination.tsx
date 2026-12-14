import { useEffect, useState } from "react";

export const MOBILE_BREAKPOINT = 900;

export function useResponsivePageSize(phoneSize: number, laptopSize: number) {
  const [isPhone, setIsPhone] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth <= MOBILE_BREAKPOINT
  );

  useEffect(() => {
    const media = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`);
    const update = () => setIsPhone(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return isPhone ? phoneSize : laptopSize;
}

export function RecordPagination({
  page,
  totalItems,
  pageSize,
  onPageChange
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.ceil(totalItems / pageSize);
  if (totalPages <= 1) return null;
  const firstItem = (page - 1) * pageSize + 1;
  const lastItem = Math.min(page * pageSize, totalItems);
  return <div className="attendance-request-pagination">
    <span>Showing {firstItem}–{lastItem} of {totalItems}</span>
    <div>
      <button className="button button-outline" type="button" disabled={page === 1} onClick={() => onPageChange(page - 1)}>Previous</button>
      <span>Page {page} of {totalPages}</span>
      <button className="button button-outline" type="button" disabled={page === totalPages} onClick={() => onPageChange(page + 1)}>Next</button>
    </div>
  </div>;
}
