import type { ReactNode } from 'react';
import { Table, TableContainer } from '@mui/material';

/**
 * A table that scrolls sideways when it's wider than its card (swipe on a phone),
 * instead of spilling over the card's edge.
 *
 * Cells don't wrap, so short values (dates, statuses, "12.3 kWh") stay on one line
 * and the table scrolls rather than squashing columns. Give long free-text cells
 * `sx={wrapCell}` to let them wrap.
 */
export function ScrollTable({ size, children }: { size?: 'small' | 'medium'; children: ReactNode }) {
  return (
    <TableContainer>
      <Table size={size} sx={{ '& th, & td': { whiteSpace: 'nowrap' } }}>
        {children}
      </Table>
    </TableContainer>
  );
}

/** For free-text cells (alert messages): wrap, but never narrower than a short phrase. */
export const wrapCell = { whiteSpace: 'normal', minWidth: 180 } as const;
