--liquibase formatted sql

--changeset climberbook:057-drop-maps-and-conditions-study
-- Maps and the climbing conditions study ("Modele") were removed from the platform.
drop table if exists map_records;
drop table if exists climbing_conditions_study_responses;

--rollback empty
