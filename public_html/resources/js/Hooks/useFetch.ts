import { useState, useCallback } from 'react';
import axios, { AxiosRequestConfig } from 'axios';

interface FetchState<T> {
    data: T | null;
    loading: boolean;
    error: string | null;
}

export function useFetch<T = unknown>() {
    const [state, setState] = useState<FetchState<T>>({
        data: null,
        loading: false,
        error: null,
    });

    const execute = useCallback(
        async (url: string, config?: AxiosRequestConfig): Promise<T | null> => {
            setState({ data: null, loading: true, error: null });
            try {
                const response = await axios<T>(url, config);
                setState({ data: response.data, loading: false, error: null });
                return response.data;
            } catch (err: unknown) {
                const message =
                    axios.isAxiosError(err)
                        ? (err.response?.data?.message ?? err.message)
                        : 'An unexpected error occurred';
                setState({ data: null, loading: false, error: message });
                return null;
            }
        },
        []
    );

    return { ...state, execute };
}
