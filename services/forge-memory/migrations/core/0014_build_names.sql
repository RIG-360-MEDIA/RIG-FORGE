-- The worker makes a build and must find it again by name. It still can not change one or put it live.
GRANT SELECT ON index_build TO forge_worker;
