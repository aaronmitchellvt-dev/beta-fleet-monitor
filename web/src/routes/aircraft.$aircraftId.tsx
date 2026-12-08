import { Typography } from '@mui/material';
import { createFileRoute } from '@tanstack/react-router';

// Placeholder: the aircraft detail page replaces this in the next commit.
export const Route = createFileRoute('/aircraft/$aircraftId')({
  component: function AircraftDetail() {
    const { aircraftId } = Route.useParams();
    return <Typography variant="h5">{aircraftId}</Typography>;
  },
});
