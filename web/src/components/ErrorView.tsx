import { Alert, Button, Stack } from '@mui/material';
import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';
import { ApiError } from '../api/client';

/** Route-level error boundary: shown when a loader or component throws. */
export function ErrorView({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const message =
    error instanceof ApiError
      ? `The API returned an error (${error.status}): ${error.message}`
      : error instanceof Error
        ? error.message
        : 'Something went wrong.';

  return (
    <Stack spacing={2} sx={{ maxWidth: 640 }}>
      <Alert severity="error">{message}</Alert>
      <Button
        variant="outlined"
        sx={{ alignSelf: 'flex-start' }}
        onClick={() => {
          reset();
          void router.invalidate(); // re-run loaders
        }}
      >
        Try again
      </Button>
    </Stack>
  );
}
