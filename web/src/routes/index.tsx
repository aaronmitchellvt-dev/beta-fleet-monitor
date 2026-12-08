import { Typography } from '@mui/material';
import { createFileRoute } from '@tanstack/react-router';

// Placeholder: the fleet overview replaces this in the next commit.
export const Route = createFileRoute('/')({
  component: () => <Typography variant="h5">Fleet overview</Typography>,
});
