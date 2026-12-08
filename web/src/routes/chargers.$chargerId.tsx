import { Typography } from '@mui/material';
import { createFileRoute } from '@tanstack/react-router';

// Placeholder: the charger session history replaces this in the next commit.
export const Route = createFileRoute('/chargers/$chargerId')({
  component: function ChargerSessions() {
    const { chargerId } = Route.useParams();
    return <Typography variant="h5">{chargerId}</Typography>;
  },
});
