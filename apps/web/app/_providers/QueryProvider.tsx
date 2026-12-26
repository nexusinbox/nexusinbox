"use client";

import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactNode, useState } from "react";
import { ApiError } from "../../lib/api/client";
import { queryKeys } from "../../lib/api/hooks";

type QueryProviderProps = {
  children: ReactNode;
};

export function QueryProvider({ children }: QueryProviderProps) {
  const [queryClient] = useState(() => {
    const client: QueryClient = new QueryClient({
      // Stopped while the page was open: read the notice now (docs/51).
      mutationCache: new MutationCache({
        onError: (error) => {
          if (error instanceof ApiError && error.code === "account_restricted") {
            void client.invalidateQueries({ queryKey: queryKeys.authSession() });
          }
        },
      }),
      defaultOptions: {
        queries: {
          retry: 1,
          refetchOnWindowFocus: false,
        },
      },
    });
    return client;
  });

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
